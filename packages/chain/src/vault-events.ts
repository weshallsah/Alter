import { BASE_TOKEN, TradeSchema, type Trade } from "@alter/core";
import { soldEvent, swappedEvent, tokenAllowedSetEvent } from "./abi.js";
import { publicClient, type Address, type ChainClient } from "./env.js";
import { syncVaultEvents, type VaultEvent, type VaultEventStore } from "./event-store.js";
import { blockTimestamps, findDeployBlock, getLogsChunked, type ChunkOptions } from "./logs.js";
import { getToken } from "./tokens.js";
import { unitsToToken, weiToEth } from "./units.js";

/** Where and how a vault's logs are read. */
export interface LogReadOptions extends ChunkOptions {
  /** First block to read. Default: the block the vault was created in (found by binary search, cached). */
  fromBlock?: bigint;
  /** Last block to read. Default: the latest block. */
  toBlock?: bigint;
  /**
   * With a store, only blocks after what it already holds are read (from the deploy block, which `fromBlock` should
   * carry), the new events are saved, and the answer is folded from everything stored. Without one, the whole range is read.
   */
  store?: VaultEventStore;
}

export interface AllowedLog {
  blockNumber: bigint;
  logIndex: number;
  args: { token: Address; allowed: boolean };
}

const byPosition = <T extends { blockNumber: bigint; logIndex: number }>(a: T, b: T) =>
  a.blockNumber !== b.blockNumber ? (a.blockNumber < b.blockNumber ? -1 : 1) : a.logIndex - b.logIndex;

/** Fold TokenAllowedSet logs (any order) into the token addresses the vault currently allows: the latest event for each token wins. */
export function allowlistFromLogs(logs: AllowedLog[]): Address[] {
  const state = new Map<Address, boolean>();
  for (const l of [...logs].sort(byPosition)) state.set(l.args.token.toLowerCase() as Address, l.args.allowed);
  return [...state].filter(([, allowed]) => allowed).map(([token]) => token);
}

async function range(vault: Address, client: ChainClient, opts: LogReadOptions): Promise<[bigint, bigint]> {
  const from = opts.fromBlock ?? (await findDeployBlock(vault, client));
  return [from, opts.toBlock ?? (await client.getBlockNumber())];
}

/** The vault's on-chain token allowlist as lowercase addresses, rebuilt from its TokenAllowedSet events. */
export async function getVaultAllowlist(vault: Address, opts: LogReadOptions & { client?: ChainClient } = {}): Promise<Address[]> {
  const client = opts.client ?? publicClient();
  if (opts.store) return allowlistFromLogs(allowedLogsOf(await syncVaultEvents(vault, { ...opts, store: opts.store, client })));
  const [from, to] = await range(vault, client, opts);
  const logs = await getLogsChunked(
    async (fromBlock, toBlock) => {
      const found = await client.getLogs({ address: vault, event: tokenAllowedSetEvent, fromBlock, toBlock });
      return found.map((l) => ({ blockNumber: l.blockNumber, logIndex: l.logIndex, args: { token: l.args.token!, allowed: l.args.allowed! } }));
    },
    from,
    to,
    opts,
  );
  return allowlistFromLogs(logs);
}

/** The TokenAllowedSet events among stored vault events, as allowlist logs. */
export const allowedLogsOf = (events: VaultEvent[]): AllowedLog[] =>
  events.filter((e) => e.kind === "allowed").map((e) => ({ blockNumber: e.blockNumber, logIndex: e.logIndex, args: { token: e.args.token as Address, allowed: e.args.allowed as boolean } }));

/** The Swapped and Sold events among stored vault events, as trade logs. */
export function tradeLogsOf(events: VaultEvent[]): { swapped: SwappedLog[]; sold: SoldLog[] } {
  const swapped: SwappedLog[] = [];
  const sold: SoldLog[] = [];
  for (const e of events) {
    const base = { blockNumber: e.blockNumber, logIndex: e.logIndex, transactionHash: e.txHash };
    if (e.kind === "swapped") swapped.push({ ...base, args: { tokenOut: e.args.tokenOut as Address, amountIn: BigInt(e.args.amountIn as string), amountOut: BigInt(e.args.amountOut as string) } });
    else if (e.kind === "sold") sold.push({ ...base, args: { tokenIn: e.args.tokenIn as Address, amountIn: BigInt(e.args.amountIn as string), ethOut: BigInt(e.args.ethOut as string) } });
  }
  return { swapped, sold };
}

export interface SwappedLog {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  args: { tokenOut: Address; amountIn: bigint; amountOut: bigint };
}
export interface SoldLog {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  args: { tokenIn: Address; amountIn: bigint; ethOut: bigint };
}

/** Swapped (ETH in, token out) and Sold (token in, ETH out) logs as Trades, oldest first. Amounts are whole units; ETH is written "ETH". Pure. */
export function tradesFromLogs(
  logs: { swapped: SwappedLog[]; sold: SoldLog[] },
  ctx: { decimals: (token: Address) => number; timestamp: (blockNumber: bigint) => number },
): Trade[] {
  const rows: { at: { blockNumber: bigint; logIndex: number }; trade: unknown }[] = [];
  for (const l of logs.swapped) {
    rows.push({
      at: l,
      trade: {
        ts: new Date(ctx.timestamp(l.blockNumber) * 1000).toISOString(),
        tokenIn: BASE_TOKEN,
        tokenOut: l.args.tokenOut.toLowerCase(),
        amountIn: weiToEth(l.args.amountIn),
        amountOut: unitsToToken(l.args.amountOut, ctx.decimals(l.args.tokenOut)),
        txId: l.transactionHash,
      },
    });
  }
  for (const l of logs.sold) {
    rows.push({
      at: l,
      trade: {
        ts: new Date(ctx.timestamp(l.blockNumber) * 1000).toISOString(),
        tokenIn: l.args.tokenIn.toLowerCase(),
        tokenOut: BASE_TOKEN,
        amountIn: unitsToToken(l.args.amountIn, ctx.decimals(l.args.tokenIn)),
        amountOut: weiToEth(l.args.ethOut),
        txId: l.transactionHash,
      },
    });
  }
  return rows
    .sort((a, b) => byPosition(a.at, b.at))
    .map((r) => TradeSchema.safeParse(r.trade))
    // A zero amount (a dust swap that rounds to nothing) is not a trade the card maths can use.
    .flatMap((p) => (p.success ? [p.data] : []));
}

/** The vault's own trades, from its Swapped and Sold events, oldest first. */
export async function getVaultTrades(vault: Address, opts: LogReadOptions & { client?: ChainClient } = {}): Promise<Trade[]> {
  const client = opts.client ?? publicClient();
  let swapped: SwappedLog[] = [];
  let sold: SoldLog[] = [];
  if (opts.store) {
    ({ swapped, sold } = tradeLogsOf(await syncVaultEvents(vault, { ...opts, store: opts.store, client })));
  } else {
    const [from, to] = await range(vault, client, opts);
    const logs = await getLogsChunked(
      (fromBlock, toBlock) => client.getLogs({ address: vault, events: [swappedEvent, soldEvent], fromBlock, toBlock }),
      from,
      to,
      opts,
    );
    for (const l of logs) {
      const base = { blockNumber: l.blockNumber, logIndex: l.logIndex, transactionHash: l.transactionHash };
      if (l.eventName === "Swapped") swapped.push({ ...base, args: { tokenOut: l.args.tokenOut!, amountIn: l.args.amountIn!, amountOut: l.args.amountOut! } });
      else if (l.eventName === "Sold") sold.push({ ...base, args: { tokenIn: l.args.tokenIn!, amountIn: l.args.amountIn!, ethOut: l.args.ethOut! } });
    }
  }
  const times = await blockTimestamps(client, [...swapped, ...sold].map((l) => l.blockNumber));
  const tokens = new Map<string, number>();
  for (const a of new Set([...swapped.map((l) => l.args.tokenOut), ...sold.map((l) => l.args.tokenIn)])) tokens.set(a, (await getToken(a, client)).decimals);
  return tradesFromLogs({ swapped, sold }, { decimals: (t) => tokens.get(t)!, timestamp: (b) => times.get(b)! });
}
