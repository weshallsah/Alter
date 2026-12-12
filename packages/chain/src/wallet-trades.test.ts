import { toEventSelector } from "viem";
import { describe, expect, it } from "vitest";
import { ethLegOf, explorerWalletTransfers, getWalletTrades, walletTradesFromTransfers, type EthLeg, type WalletTransfer } from "./wallet-trades.js";
import { blockTime, fakeClient, OWNER, TOKEN, WETH } from "./__testing__/fake-client.js";

const OTHER = "0x00000000000000000000000000000000000000e1";
const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const DEPOSIT = toEventSelector("event Deposit(address indexed dst, uint256 wad)");
const WITHDRAWAL = toEventSelector("event Withdrawal(address indexed src, uint256 wad)");
const hex = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
const ETH = 10n ** 18n;
const ctx = { decimals: () => 8, timestamp: (b: bigint) => blockTime(b) };
const tr = (hash: string, token: string, delta: bigint, block = 10n): WalletTransfer => ({ blockNumber: block, logIndex: 1, transactionHash: hash, token: token as never, delta });
const legs = (o: Record<string, Partial<EthLeg>>) => new Map(Object.entries(o).map(([k, v]) => [k, { deposited: 0n, withdrawn: 0n, ...v }]));

describe("ethLegOf", () => {
  it("sums only WETH deposits and withdrawals", () => {
    const logs = [
      { address: WETH, topics: [DEPOSIT, hex(1n)], data: hex(ETH / 100n) },
      { address: WETH, topics: [WITHDRAWAL, hex(1n)], data: hex(ETH / 50n) },
      { address: OTHER, topics: [DEPOSIT, hex(1n)], data: hex(ETH) },
    ];
    expect(ethLegOf(logs, WETH)).toEqual({ deposited: ETH / 100n, withdrawn: ETH / 50n });
  });
});

describe("walletTradesFromTransfers", () => {
  it("a token in with ETH wrapped is a buy, a token out with ETH unwrapped is a sell", () => {
    const trades = walletTradesFromTransfers(
      [tr("0xb", TOKEN, 200_00000000n, 10n), tr("0xs", TOKEN, -100_00000000n, 20n)],
      legs({ "0xb": { deposited: ETH / 100n }, "0xs": { withdrawn: ETH / 200n } }),
      ctx,
    );
    expect(trades).toEqual([
      { ts: new Date(blockTime(10) * 1000).toISOString(), tokenIn: "ETH", tokenOut: TOKEN, amountIn: 0.01, amountOut: 200, txId: "0xb" },
      { ts: new Date(blockTime(20) * 1000).toISOString(), tokenIn: TOKEN, tokenOut: "ETH", amountIn: 100, amountOut: 0.005, txId: "0xs" },
    ]);
  });

  it("skips plain sends and receives (no ETH leg), self-transfers and two-token transactions", () => {
    const trades = walletTradesFromTransfers(
      [tr("0xsend", TOKEN, -5n), tr("0xrecv", TOKEN, 5n), tr("0xself", TOKEN, 7n), tr("0xself", TOKEN, -7n), tr("0xtwo", TOKEN, 5n), tr("0xtwo", OTHER, -5n)],
      legs({ "0xsend": {}, "0xrecv": {}, "0xself": { deposited: ETH }, "0xtwo": { deposited: ETH } }),
      ctx,
    );
    expect(trades).toEqual([]);
  });

  it("a buy needs a deposit and a sell needs a withdrawal", () => {
    expect(walletTradesFromTransfers([tr("0xa", TOKEN, 10n)], legs({ "0xa": { withdrawn: ETH } }), ctx)).toEqual([]);
    expect(walletTradesFromTransfers([tr("0xa", TOKEN, -10n)], legs({ "0xa": { deposited: ETH } }), ctx)).toEqual([]);
  });
});

describe("getWalletTrades", () => {
  it("reads Transfers in and out of the wallet for the stock tokens and matches each to its receipt", async () => {
    const pad = (a: string) => `0x${a.slice(2).padStart(64, "0")}`;
    const client = fakeClient({ latest: 100n });
    const base = { address: TOKEN, logIndex: 0 };
    const logs = [
      { ...base, blockNumber: 10n, transactionHash: "0xbuy", args: { from: OTHER, to: OWNER, value: 300_00000000n }, direction: "in" },
      { ...base, blockNumber: 20n, transactionHash: "0xsell", args: { from: OWNER, to: OTHER, value: 100_00000000n }, direction: "out" },
      { ...base, blockNumber: 30n, transactionHash: "0xsend", args: { from: OWNER, to: OTHER, value: 1n }, direction: "out" },
    ];
    const receipts: Record<string, unknown> = {
      "0xbuy": { logs: [{ address: WETH, topics: [DEPOSIT, pad(OTHER)], data: hex(ETH / 10n) }] },
      "0xsell": { logs: [{ address: WETH, topics: [WITHDRAWAL, pad(OTHER)], data: hex(ETH / 20n) }] },
      "0xsend": { logs: [] },
    };
    Object.assign(client, {
      async getLogs({ address, args, fromBlock, toBlock }: { address: string[]; args: { to?: string; from?: string }; fromBlock: bigint; toBlock: bigint }) {
        expect(address).toEqual([TOKEN]);
        const dir = args.to ? "in" : "out";
        expect((args.to ?? args.from)!.toLowerCase()).toBe(OWNER);
        return logs.filter((l) => l.direction === dir && l.blockNumber >= fromBlock && l.blockNumber <= toBlock);
      },
      async getTransactionReceipt({ hash }: { hash: string }) {
        return receipts[hash];
      },
    });
    const trades = await getWalletTrades(OWNER as never, [{ address: TOKEN as never, decimals: 8 }], { fromBlock: 0n, client, weth: WETH as never });
    expect(trades.map((t) => [t.txId, t.tokenIn === "ETH" ? "buy" : "sell", t.amountIn, t.amountOut])).toEqual([
      ["0xbuy", "buy", 0.1, 300],
      ["0xsell", "sell", 100, 0.05],
    ]);
  });

  it("reads nothing when there are no stock tokens", async () => {
    expect(await getWalletTrades(OWNER as never, [], { fromBlock: 0n, client: {} as never })).toEqual([]);
  });
});

describe("explorerWalletTransfers", () => {
  const row = (o: Record<string, string>) => ({ blockNumber: "10", timeStamp: "1800000020", hash: "0xAB", from: OTHER, to: OWNER, value: "500", contractAddress: TOKEN, transactionIndex: "3", ...o });
  const answer = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;

  it("keeps only the stock tokens into or out of the wallet, with block times, and sends the key and chain id", async () => {
    const urls: URL[] = [];
    const fetcher = (async (url: URL) => {
      urls.push(url);
      return new Response(JSON.stringify({ status: "1", message: "OK", result: [row({}), row({ hash: "0xcd", from: OWNER, to: OTHER, value: "200", blockNumber: "11", timeStamp: "1800000022" }), row({ contractAddress: OTHER }), row({ from: OTHER, to: a(5) })] }));
    }) as unknown as typeof fetch;
    const { transfers, times } = await explorerWalletTransfers(OWNER as never, [TOKEN as never], { apiKey: "k", fetch: fetcher });
    expect(transfers.map((t) => [t.transactionHash, t.delta])).toEqual([["0xab", 500n], ["0xcd", -200n]]);
    expect(times.get(11n)).toBe(1800000022);
    expect(urls[0]!.searchParams.get("chainid")).toBe("84532");
    expect(urls[0]!.searchParams.get("action")).toBe("tokentx");
    expect(urls[0]!.searchParams.get("apikey")).toBe("k");
  });

  it("reads the next page while a page is full", async () => {
    const pages: string[] = [];
    const fetcher = (async (url: URL) => {
      pages.push(url.searchParams.get("page")!);
      const n = url.searchParams.get("page") === "1" ? 1000 : 2;
      return new Response(JSON.stringify({ status: "1", message: "OK", result: Array.from({ length: n }, () => row({})) }));
    }) as unknown as typeof fetch;
    const { transfers } = await explorerWalletTransfers(OWNER as never, [TOKEN as never], { apiKey: "k", fetch: fetcher });
    expect(pages).toEqual(["1", "2"]);
    expect(transfers).toHaveLength(1002);
  });

  it("treats 'no transactions found' as empty and a refusal as an error", async () => {
    expect((await explorerWalletTransfers(OWNER as never, [TOKEN as never], { apiKey: "k", fetch: answer({ status: "0", message: "No transactions found", result: [] }) })).transfers).toEqual([]);
    await expect(explorerWalletTransfers(OWNER as never, [TOKEN as never], { apiKey: "bad", fetch: answer({ status: "0", message: "NOTOK", result: "Invalid API Key" }) })).rejects.toThrow(/Invalid API Key/);
  });
});
