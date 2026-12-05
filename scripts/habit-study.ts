// Habit study: how many active SaucerSwap traders have a habit alter can find?
//
// Read-only. Uses the public mirror node of the chosen network (mainnet by default), signs
// nothing, needs no keys and no .env. Finds the most active callers of the SaucerSwap V1
// routers, reads each one's swap history with the same code the app uses (getHistory), runs
// the same habit extraction (extractHabits), and writes:
//   - out/habit-study.raw.json   per wallet results (git ignored: it names accounts)
//   - docs/habit-study.md        totals only, no account ids, for the README and validation.md
//
//   pnpm --filter @alter/scripts habit-study [--wallets 50] [--days 30] [--pages 10]
//     [--min-calls 5] [--max-calls 300] [--network mainnet|testnet] [--concurrency 2]
// --max-calls leaves out the busiest callers (likely bots and market makers).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE_TOKEN, extractHabits, NetworkSchema, type Habit, type Network } from "@alter/core";
import { addressToId, getHistory, getToken, mirrorGet, NETWORKS } from "@alter/chain";

const here = dirname(fileURLToPath(import.meta.url));
const RAW_PATH = resolve(here, "out/habit-study.raw.json");
const SUMMARY_PATH = resolve(here, "../docs/habit-study.md");

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const n = Number(process.argv[i + 1]);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} needs a positive whole number`);
  return n;
}
function networkArg(): Network {
  const i = process.argv.indexOf("--network");
  return NetworkSchema.parse(i < 0 ? "mainnet" : process.argv[i + 1]);
}

const opts = {
  network: networkArg(),
  wallets: arg("wallets", 50),
  days: arg("days", 30),
  pages: arg("pages", 10),
  minCalls: arg("min-calls", 5),
  maxCalls: arg("max-calls", 300),
  concurrency: arg("concurrency", 2),
};

// ---------- 1. the most active router callers ----------

interface ContractResultRow {
  from: string | null;
  timestamp: string;
}

/** EVM sender to "0.0.x": long-zero addresses directly, aliases through the mirror node. */
const idCache = new Map<string, string | null>();
async function accountIdOf(address: string): Promise<string | null> {
  const key = address.toLowerCase();
  if (idCache.has(key)) return idCache.get(key)!;
  let id = addressToId(key);
  if (!id) {
    try {
      id = (await mirrorGet<{ account: string }>(`/api/v1/accounts/${key}?transactions=false`, opts.network, 3)).account;
    } catch {
      id = null;
    }
  }
  idCache.set(key, id);
  return id;
}

async function activeTraders(since: Date): Promise<{ accountId: string; calls: number }[]> {
  const calls = new Map<string, number>();
  const sinceSec = Math.floor(since.getTime() / 1000);
  for (const router of NETWORKS[opts.network].v1Routers) {
    let path: string | null = `/api/v1/contracts/${router}/results?limit=100&order=desc&timestamp=gte:${sinceSec}`;
    for (let page = 0; path && page < opts.pages; page++) {
      const body: { results: ContractResultRow[]; links: { next: string | null } } = await mirrorGet(path, opts.network, 3);
      for (const r of body.results) if (r.from) calls.set(r.from.toLowerCase(), (calls.get(r.from.toLowerCase()) ?? 0) + 1);
      path = body.links.next;
    }
  }
  const ranked = [...calls.entries()].filter(([, n]) => n >= opts.minCalls && n <= opts.maxCalls).sort((a, b) => b[1] - a[1]);
  const out: { accountId: string; calls: number }[] = [];
  for (const [address, n] of ranked) {
    if (out.length >= opts.wallets) break;
    const accountId = await accountIdOf(address);
    if (accountId && !out.some((o) => o.accountId === accountId)) out.push({ accountId, calls: n });
  }
  return out;
}

// ---------- 2. each wallet's habits ----------

interface WalletResult {
  accountId: string;
  routerCalls: number;
  trades: number;
  buys: number;
  sells: number;
  pricedTokens: number;
  habits: Omit<Habit, "evidenceTxIds">[];
  note?: string;
  error?: string;
}

async function study(accountId: string, routerCalls: number, since: Date): Promise<WalletResult> {
  try {
    const h = await getHistory(accountId, opts.network, { from: since, limit: 200 });
    const habits = extractHabits(h.trades, h.pricesByToken).map(({ evidenceTxIds: _ids, ...rest }) => rest);
    return {
      accountId,
      routerCalls,
      trades: h.trades.length,
      buys: h.trades.filter((t) => t.tokenIn === BASE_TOKEN && t.tokenOut !== BASE_TOKEN).length,
      sells: h.trades.filter((t) => t.tokenOut === BASE_TOKEN && t.tokenIn !== BASE_TOKEN).length,
      pricedTokens: Object.values(h.pricesByToken).filter((p) => p.length > 0).length,
      habits,
      ...(h.note ? { note: h.note } : {}),
    };
  } catch (err) {
    return { accountId, routerCalls, trades: 0, buys: 0, sells: 0, pricedTokens: 0, habits: [], error: (err as Error).message };
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

// ---------- 3. totals ----------

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : "n/a");
const fmt = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

async function summarize(results: WalletResult[], since: Date, startedAt: Date): Promise<string> {
  const read = results.filter((r) => !r.error);
  const traded = read.filter((r) => r.trades > 0);
  const enough = traded.filter((r) => r.buys + r.sells >= 5);
  const withHabit = traded.filter((r) => r.habits.length > 0);
  const habits = withHabit.flatMap((r) => r.habits);
  const buyHabits = habits.filter((h) => h.side !== "sell");
  const sellHabits = habits.filter((h) => h.side === "sell");

  const byToken = new Map<string, number>();
  for (const h of habits) byToken.set(h.token, (byToken.get(h.token) ?? 0) + 1);
  const topTokens = await Promise.all(
    [...byToken.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(async ([id, n]) => {
        const symbol = await getToken(id, opts.network).then((t) => t.symbol).catch(() => id);
        return `${symbol} (${id}): ${n}`;
      }),
  );
  const byWindow = new Map<number, number>();
  for (const h of habits) byWindow.set(h.windowMin, (byWindow.get(h.windowMin) ?? 0) + 1);

  return `# habit study: ${opts.network}

how many active SaucerSwap traders have a trading habit alter can find? this is the answer from
\`scripts/habit-study.ts\`, which runs the app's own history reader and habit extraction over
real ${opts.network} wallets. read only: it signs nothing. totals only, no account ids.

run on ${startedAt.toISOString().slice(0, 10)}, trades from ${since.toISOString().slice(0, 10)} (${opts.days} days).

## result

| | count |
|---|---|
| active V1 router callers studied (top by calls, ${opts.minCalls} to ${opts.maxCalls} calls) | ${results.length} |
| histories read without error | ${read.length} |
| with at least one direct V1 swap | ${traded.length} |
| with at least 5 swaps (enough for a habit) | ${enough.length} |
| **with at least one habit alter can arm** | **${withHabit.length}** (${pct(withHabit.length, traded.length)} of wallets that swapped, ${pct(withHabit.length, enough.length)} of those with 5+ swaps) |
| habits found | ${habits.length} (${buyHabits.length} buy the dip, ${sellHabits.length} sell the rise) |

## what the habits look like

| | median |
|---|---|
| move before a buy habit's trades | ${fmt(median(buyHabits.map((h) => h.medianDipPct)))}% |
| move before a sell habit's trades | ${fmt(median(sellHabits.map((h) => h.medianDipPct)))}% |
| HBAR per trade | ${fmt(median(habits.map((h) => h.medianSize)))} |
| trades behind each habit | ${fmt(median(habits.map((h) => h.count)), 0)} |
| minutes between the habit's trades | ${fmt(median(habits.map((h) => h.medianGapMin)), 0)} |

window the move was measured over: ${[...byWindow.entries()].sort((a, b) => a[0] - b[0]).map(([w, n]) => `${w} min: ${n}`).join(", ") || "none"}

most common tokens: ${topTokens.join(", ") || "none"}

## limits of this study

- only direct calls to SaucerSwap **V1** routers count, as in the app. swaps on V2, through
  aggregators or wallet contracts are not seen, so this undercounts both traders and habits.
- the sample is the most active V1 callers in the last ${opts.days} days, not all hedera users.
  callers with more than ${opts.maxCalls} calls were left out as likely bots; some bots may remain.
- busy pools' price series are cut to the most recent part, so older trades may lack prices and
  a habit that exists can be missed. a "habit" is a measured pattern, not a promise of profit.
`;
}

// ---------- run ----------

const startedAt = new Date();
const since = new Date(startedAt.getTime() - opts.days * 86_400_000);
console.log(`habit study on ${opts.network}: up to ${opts.wallets} wallets, last ${opts.days} days (read only)`);

const traders = await activeTraders(since);
console.log(`found ${traders.length} active V1 router callers`);

mkdirSync(dirname(RAW_PATH), { recursive: true });
const results: WalletResult[] = [];
await mapLimit(traders, opts.concurrency, async (t, i) => {
  const r = await study(t.accountId, t.calls, since);
  results.push(r);
  console.log(
    `[${i + 1}/${traders.length}] ${r.accountId}: ${r.error ? `error: ${r.error}` : `${r.trades} swaps, ${r.habits.length} habit(s)`}`,
  );
  writeFileSync(RAW_PATH, JSON.stringify({ opts, startedAt, results }, null, 2));
});

writeFileSync(SUMMARY_PATH, await summarize(results, since, startedAt));
console.log(`\nper wallet: ${RAW_PATH}\ntotals:     ${SUMMARY_PATH}`);
