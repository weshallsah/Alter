import { readFileSync } from "node:fs";
import { BASE_TOKEN, PricePointSchema, TradeSchema, type PricePoint, type Trade } from "@alter/core";
import { publicClient, type Address, type ChainClient } from "./env.js";
import { NoPoolError } from "./market.js";
import { blockAtOrBefore, findDeployBlock } from "./logs.js";
import { readPoolPriceSeries } from "./prices.js";
import { getVaultTrades, type LogReadOptions } from "./vault-events.js";
import { getWalletTrades, type ExplorerOptions } from "./wallet-trades.js";

/** Without `from`, history prices are read this far back. (The trades are all of the vault's own.) */
export const HISTORY_LOOKBACK_DAYS = 3;
/** getHistory reads prices for at most this many tokens (the most traded ones). */
const MAX_PRICED_TOKENS = 6;

export interface HistoryOptions extends LogReadOptions {
  /** Most trades to return (the most recent ones). Default 200. */
  limit?: number;
  /** Where the price series starts. Default: HISTORY_LOOKBACK_DAYS before `to`. */
  from?: Date;
  to?: Date;
  client?: ChainClient;
  /**
   * Also read the owner's own wallet: its Transfers of these stock tokens, matched to the ETH leg of the swap.
   * They are read from `fromBlock` (or the vault's deploy block) and merged with the vault's trades.
   */
  wallet?: { owner: Address; tokens: { address: Address; decimals: number }[]; explorer?: ExplorerOptions };
}

// ---------- Sample fallback ----------

export interface SampleHistory {
  label: string;
  trades: Trade[];
  prices: Record<string, PricePoint[]>;
}

/** The labelled sample in samples/history.sample.json: synthetic data in the shape of a real history, not a live read. */
export function loadSampleHistory(): SampleHistory {
  const raw = JSON.parse(readFileSync(new URL("../samples/history.sample.json", import.meta.url), "utf8")) as {
    label: string;
    tokenId: string;
    trades: unknown[];
    prices: unknown[];
  };
  return {
    label: raw.label,
    trades: raw.trades.map((t) => TradeSchema.parse(t)),
    prices: { [raw.tokenId]: raw.prices.map((p) => PricePointSchema.parse(p)) },
  };
}

export interface History {
  source: "live" | "sample";
  /** Set for the sample. */
  label?: string;
  trades: Trade[];
  pricesByToken: Record<string, PricePoint[]>;
  /** The period the prices were asked for. */
  from: string;
  to: string;
  /** Anything the caller should show: no trades, a cut price series, a token with no pool. */
  note?: string;
  /** Trades whose hash is in `opts.seeded`: demo data a seeding script made, not real trading. */
  seededTxIds: string[];
}

/**
 * The vault's own trades (from its Swapped and Sold events), plus the owner's wallet trades of the stock tokens when `opts.wallet` is given, plus the pool price series of every token traded,
 * from 6 h before the first trade to 1 h after the last. Trades on other venues or of other tokens are not included:
 * history is the vault's own trades, the wallet's stock-token trades plus seeded history (`opts.seeded` names the hashes a seeding script made).
 * `opts.sample` or ALTER_HISTORY_SOURCE=sample returns the labelled sample instead. A failed live read throws:
 * falling back is the caller's decision.
 */
export async function getHistory(
  vault: Address | null,
  opts: HistoryOptions & { sample?: boolean; seeded?: Iterable<string> } = {},
): Promise<History> {
  if (opts.sample || process.env.ALTER_HISTORY_SOURCE === "sample") {
    const sample = loadSampleHistory();
    const times = [...sample.trades.map((t) => t.ts), ...Object.values(sample.prices).flat().map((p) => p.at)].sort();
    return {
      source: "sample",
      label: sample.label,
      trades: sample.trades,
      pricesByToken: sample.prices,
      from: times[0]!,
      to: times[times.length - 1]!,
      seededTxIds: [],
    };
  }

  let trades: Trade[] = [];
  if (vault) {
    try {
      trades = (await getVaultTrades(vault, opts)).slice(-(opts.limit ?? 200));
    } catch (err) {
      throw new Error(`could not read the trades of vault ${vault}: ${(err as Error).message}`);
    }
  }
  const notes: string[] = [];
  if (opts.wallet && opts.wallet.tokens.length > 0) {
    const { owner, tokens, explorer } = opts.wallet;
    const common = { client: opts.client, maxRange: opts.maxRange, concurrency: opts.concurrency };
    // Without the explorer: from the vault's deploy block, or the last HISTORY_LOOKBACK_DAYS when there is no vault.
    const scan = async () => {
      const client = opts.client ?? publicClient();
      const fromBlock =
        opts.fromBlock ??
        (vault ? await findDeployBlock(vault, client) : await blockAtOrBefore(client, Math.floor(Date.now() / 1000) - HISTORY_LOOKBACK_DAYS * 86_400));
      return getWalletTrades(owner, tokens, { ...common, fromBlock, toBlock: opts.toBlock });
    };
    try {
      let own: Trade[];
      if (explorer) {
        try {
          // The explorer has the wallet's whole history, from before the vault too.
          own = await getWalletTrades(owner, tokens, { ...common, fromBlock: 0n, explorer });
        } catch (err) {
          notes.push(`the explorer could not be read (${(err as Error).message}), so only recent wallet trades were scanned`);
          own = await scan();
        }
      } else own = await scan();
      trades = [...trades, ...own].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)).slice(-(opts.limit ?? 200));
    } catch (err) {
      // The vault's own trades are still a history; say what is missing.
      notes.push(`the wallet's own trades could not be read: ${(err as Error).message}`);
    }
  }
  const seeded = new Set(opts.seeded ?? []);
  const seededTxIds = trades.filter((t) => seeded.has(t.txId)).map((t) => t.txId);
  if (trades.length === 0) {
    const to = opts.to ?? new Date();
    const from = opts.from ?? new Date(to.getTime() - HISTORY_LOOKBACK_DAYS * 86_400_000);
    return { source: "live", trades, pricesByToken: {}, from: from.toISOString(), to: to.toISOString(), note: [`no trades found for ${vault ? `vault ${vault}` : "this wallet"}`, ...notes].join("; "), seededTxIds };
  }

  const range = {
    from: opts.from ?? new Date(Date.parse(trades[0]!.ts) - 6 * 3_600_000),
    to: opts.to ?? new Date(Date.parse(trades[trades.length - 1]!.ts) + 3_600_000),
  };
  const counts = new Map<string, number>();
  for (const t of trades) {
    for (const id of [t.tokenIn, t.tokenOut]) if (id !== BASE_TOKEN) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const tokens = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  if (tokens.length > MAX_PRICED_TOKENS) notes.push(`prices read for the ${MAX_PRICED_TOKENS} most traded of ${tokens.length} tokens`);

  const pricesByToken: Record<string, PricePoint[]> = {};
  for (const tokenId of tokens.slice(0, MAX_PRICED_TOKENS)) {
    try {
      const series = await readPoolPriceSeries(tokenId, range, { client: opts.client });
      pricesByToken[tokenId] = series.points;
      if (series.truncated) notes.push(`prices of ${tokenId} start at ${series.from} (series cut to the most recent part)`);
    } catch (err) {
      if (!(err instanceof NoPoolError)) throw new Error(`could not read the pool prices of ${tokenId}: ${(err as Error).message}`);
      pricesByToken[tokenId] = [];
      notes.push(err.message);
    }
  }
  return {
    source: "live",
    trades,
    pricesByToken,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    ...(notes.length ? { note: notes.join("; ") } : {}),
    seededTxIds,
  };
}
