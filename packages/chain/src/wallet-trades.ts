import { BASE_TOKEN, TradeSchema, type Trade } from "@alter/core";
import { parseAbiItem, toEventSelector } from "viem";
import { publicClient, type Address, type ChainClient } from "./env.js";
import { blockTimestamps, getLogsChunked, type ChunkOptions } from "./logs.js";
import { wethAddress } from "./market.js";
import { unitsToToken, weiToEth } from "./units.js";

export const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const DEPOSIT_TOPIC = toEventSelector("event Deposit(address indexed dst, uint256 wad)");
const WITHDRAWAL_TOPIC = toEventSelector("event Withdrawal(address indexed src, uint256 wad)");

/** One ERC-20 Transfer of a stock token into or out of the wallet. */
export interface WalletTransfer {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  token: Address;
  /** Positive when the wallet received the token, negative when it sent it (smallest unit). */
  delta: bigint;
}

/** What WETH did in one transaction: ETH wrapped (a buy paid with ETH) and ETH unwrapped (a sell paid out in ETH), in wei. */
export interface EthLeg {
  deposited: bigint;
  withdrawn: bigint;
}

/** Sum the WETH Deposit and Withdrawal logs of a receipt. Pure. */
export function ethLegOf(logs: { address: string; topics: readonly string[]; data: string }[], weth: string): EthLeg {
  const leg: EthLeg = { deposited: 0n, withdrawn: 0n };
  for (const l of logs) {
    if (l.address.toLowerCase() !== weth.toLowerCase()) continue;
    if (l.topics[0] === DEPOSIT_TOPIC) leg.deposited += BigInt(l.data);
    else if (l.topics[0] === WITHDRAWAL_TOPIC) leg.withdrawn += BigInt(l.data);
  }
  return leg;
}

/**
 * Wallet transfers of stock tokens as Trades, oldest first. Per transaction the wallet must move exactly one stock token
 * and the transaction must carry the ETH leg of a swap: tokens in plus ETH wrapped is a buy, tokens out plus ETH
 * unwrapped is a sell. A plain send, a receive or a token-for-token swap has no ETH leg and is not a trade. Pure.
 */
export function walletTradesFromTransfers(
  transfers: WalletTransfer[],
  legs: Map<string, EthLeg>,
  ctx: { decimals: (token: Address) => number; timestamp: (blockNumber: bigint) => number },
): Trade[] {
  const byTx = new Map<string, WalletTransfer[]>();
  for (const t of transfers) byTx.set(t.transactionHash, [...(byTx.get(t.transactionHash) ?? []), t]);
  const rows: { blockNumber: bigint; logIndex: number; trade: unknown }[] = [];
  for (const [txHash, list] of byTx) {
    const net = new Map<Address, bigint>();
    for (const t of list) net.set(t.token, (net.get(t.token) ?? 0n) + t.delta);
    const moved = [...net].filter(([, d]) => d !== 0n);
    const leg = legs.get(txHash);
    if (moved.length !== 1 || !leg) continue;
    const [token, delta] = moved[0]!;
    const first = list[0]!;
    const ts = new Date(ctx.timestamp(first.blockNumber) * 1000).toISOString();
    const tokenAmount = unitsToToken(delta < 0n ? -delta : delta, ctx.decimals(token));
    if (delta > 0n && leg.deposited > 0n) {
      rows.push({ ...first, trade: { ts, tokenIn: BASE_TOKEN, tokenOut: token.toLowerCase(), amountIn: weiToEth(leg.deposited), amountOut: tokenAmount, txId: txHash } });
    } else if (delta < 0n && leg.withdrawn > 0n) {
      rows.push({ ...first, trade: { ts, tokenIn: token.toLowerCase(), tokenOut: BASE_TOKEN, amountIn: tokenAmount, amountOut: weiToEth(leg.withdrawn), txId: txHash } });
    }
  }
  return rows
    .sort((a, b) => (a.blockNumber !== b.blockNumber ? (a.blockNumber < b.blockNumber ? -1 : 1) : a.logIndex - b.logIndex))
    .flatMap((r) => {
      const p = TradeSchema.safeParse(r.trade);
      return p.success ? [p.data] : [];
    });
}

/** Etherscan v2 (one key for every chain, Basescan included): reads a wallet's whole token history in a few calls. */
export interface ExplorerOptions {
  apiKey: string;
  /** Default 84532 (Base Sepolia). */
  chainId?: number;
  /** Default ETHERSCAN_V2_URL. */
  url?: string;
  fetch?: typeof fetch;
  /** Pages of 1000 read at most. Default 10 (the API serves no more than 10,000 rows). */
  maxPages?: number;
}

export const ETHERSCAN_V2_URL = "https://api.etherscan.io/v2/api";

/**
 * Every Transfer of the given tokens into or out of the wallet, from the explorer's `tokentx` list (no block-range limit),
 * plus each transfer's block time. Throws when the explorer refuses (bad key, rate limit).
 */
export async function explorerWalletTransfers(
  wallet: Address,
  tokens: Address[],
  opts: ExplorerOptions,
): Promise<{ transfers: WalletTransfer[]; times: Map<bigint, number> }> {
  const me = wallet.toLowerCase();
  const wanted = new Set(tokens.map((t) => t.toLowerCase()));
  const get = opts.fetch ?? fetch;
  const transfers: WalletTransfer[] = [];
  const times = new Map<bigint, number>();
  const pageSize = 1000;
  for (let page = 1; page <= (opts.maxPages ?? 10); page++) {
    const url = new URL(opts.url ?? ETHERSCAN_V2_URL);
    for (const [k, v] of Object.entries({ chainid: String(opts.chainId ?? 84532), module: "account", action: "tokentx", address: me, startblock: "0", endblock: "99999999", page: String(page), offset: String(pageSize), sort: "asc", apikey: opts.apiKey })) {
      url.searchParams.set(k, v);
    }
    const res = await get(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`explorer: HTTP ${res.status}`);
    const body = (await res.json()) as { status?: string; message?: string; result?: unknown };
    if (!Array.isArray(body.result)) {
      // "No transactions found" is an empty answer, not an error.
      if (/no (transactions|records) found/i.test(body.message ?? "")) break;
      throw new Error(`explorer: ${typeof body.result === "string" ? body.result : (body.message ?? "unexpected answer")}`);
    }
    const rows = body.result as Record<string, string>[];
    for (const r of rows) {
      const token = (r.contractAddress ?? "").toLowerCase();
      if (!wanted.has(token)) continue;
      const from = (r.from ?? "").toLowerCase();
      const to = (r.to ?? "").toLowerCase();
      if (from !== me && to !== me) continue;
      const blockNumber = BigInt(r.blockNumber!);
      const value = BigInt(r.value!);
      // A self-transfer nets to zero, like the two log reads do.
      const delta = (to === me ? value : 0n) - (from === me ? value : 0n);
      transfers.push({ blockNumber, logIndex: Number(r.logIndex ?? r.transactionIndex ?? 0), transactionHash: r.hash!.toLowerCase(), token: token as Address, delta });
      times.set(blockNumber, Number(r.timeStamp));
    }
    if (rows.length < pageSize) break;
  }
  return { transfers, times };
}

export interface WalletTradeOptions extends ChunkOptions {
  /** First block to read: where the wallet's history is wanted from (the vault's deploy block). Not used with `explorer`. */
  fromBlock: bigint;
  toBlock?: bigint;
  client?: ChainClient;
  /** Default: the WETH env. */
  weth?: Address;
  /** Read the whole history from the explorer instead of scanning blocks from `fromBlock`. */
  explorer?: ExplorerOptions;
}

/**
 * The wallet's own trades of the given stock tokens: its ERC-20 Transfers (in and out) of those token addresses,
 * each transaction matched to the ETH leg in its receipt. With `opts.explorer` the transfers come from the explorer
 * (the wallet's whole history); without, from Transfer logs scanned from `opts.fromBlock`. Trades made through the vault are not
 * here (the vault holds those tokens, not the wallet); they come from the vault's events.
 */
export async function getWalletTrades(wallet: Address, tokens: { address: Address; decimals: number }[], opts: WalletTradeOptions): Promise<Trade[]> {
  if (tokens.length === 0) return [];
  const client = opts.client ?? publicClient();
  const me = wallet.toLowerCase() as Address;
  const addresses = tokens.map((t) => t.address.toLowerCase() as Address);
  let transfers: WalletTransfer[];
  let knownTimes = new Map<bigint, number>();
  if (opts.explorer) {
    ({ transfers, times: knownTimes } = await explorerWalletTransfers(me, addresses, opts.explorer));
  } else {
    transfers = await scanTransfers(client, me, addresses, opts);
  }
  if (transfers.length === 0) return [];

  const weth = (opts.weth ?? wethAddress()).toLowerCase();
  const legs = new Map<string, EthLeg>();
  const hashes = [...new Set(transfers.map((t) => t.transactionHash))];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(opts.concurrency ?? 6, hashes.length) }, async () => {
      while (next < hashes.length) {
        const hash = hashes[next++]!;
        const receipt = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
        legs.set(hash, ethLegOf(receipt.logs, weth));
      }
    }),
  );
  const times = new Map(knownTimes);
  const missing = transfers.map((t) => t.blockNumber).filter((b) => !times.has(b));
  if (missing.length) for (const [b, ts] of await blockTimestamps(client, missing)) times.set(b, ts);
  const decimals = new Map(tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
  return walletTradesFromTransfers(transfers, legs, { decimals: (t) => decimals.get(t.toLowerCase())!, timestamp: (b) => times.get(b)! });
}

/** The wallet's Transfer logs of these tokens, in and out, from `opts.fromBlock`, a block window at a time. */
async function scanTransfers(client: ChainClient, me: Address, addresses: Address[], opts: WalletTradeOptions): Promise<WalletTransfer[]> {
  const to = opts.toBlock ?? (await client.getBlockNumber());
  const fetchWindow = async (fromBlock: bigint, toBlock: bigint) => {
    const [incoming, outgoing] = await Promise.all([
      client.getLogs({ address: addresses, event: transferEvent, args: { to: me }, fromBlock, toBlock }),
      client.getLogs({ address: addresses, event: transferEvent, args: { from: me }, fromBlock, toBlock }),
    ]);
    return [...incoming.map((l) => ({ l, sign: 1n })), ...outgoing.map((l) => ({ l, sign: -1n }))];
  };
  const logs = await getLogsChunked(fetchWindow, opts.fromBlock, to, opts);
  // A transfer from the wallet to itself shows up in both lists and nets to zero.
  return logs.map(({ l, sign }) => ({
    blockNumber: l.blockNumber,
    logIndex: l.logIndex,
    transactionHash: l.transactionHash,
    token: l.address.toLowerCase() as Address,
    delta: sign * l.args.value!,
  }));
}
