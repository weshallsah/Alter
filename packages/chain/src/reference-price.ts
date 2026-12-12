// Display-only reference price of the REAL stock behind a test token (tAAPL -> AAPL), read from the Chainlink NAV feeds on Base MAINNET (8453).
// This is the only mainnet access in the app and it is read-only: eth_call through a public client created with the mainnet chain, plus GETs to the
// Coinbase Tokenized Stocks API. No wallet client, no signing, no transaction. Triggers and the worker use the pool price and must not import this.
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { base } from "viem/chains";
import { TOKENIZED_STOCKS_API_URL, listTokenizedStocks, type TokenizedStock } from "./stocks.js";

export const BASE_MAINNET_ID = 8453;
/** The three real stocks behind the test tokens. */
export const REFERENCE_SYMBOLS = ["AAPL", "NVDA", "TSLA"] as const;
/** A feed whose last update is older than this is "stale". Four days covers a long weekend with a holiday. */
export const STALE_AFTER_MS = 4 * 24 * 60 * 60 * 1000;
export const REFERENCE_CACHE_MS = 60_000;
export const REFERENCE_LABEL = "Real stock reference (Chainlink, Base mainnet). Display only.";

export type ReferenceState = "open" | "closed" | "stale" | "unavailable";
export interface ReferencePrice {
  /** The real stock's ticker, e.g. "AAPL". */
  symbol: string;
  /** USD per token as the feed publishes it (NAV per token). null when unavailable. */
  price: number | null;
  /** The feed's last update, ISO 8601 (UTC). null when unavailable. */
  updatedAt: string | null;
  state: ReferenceState;
  /** The registry's oracle pause flag for this token (true during a corporate action). null when it could not be read. */
  paused: boolean | null;
  /** Short human text for the UI. */
  text: string;
}

/** The only client surface this module uses: two reads. A mock implements these. */
export interface ReferenceClient {
  getChainId(): Promise<number>;
  readContract(args: { address: Address; abi: unknown; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}

// Chainlink AggregatorV3 view functions only (the same ones scripts/base-deploy.ts reads). description() is used to check the feed is the right stock.
const feedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

// Coinbase's Onchain Registry (a single contract, separate from the tokens) that the NAV feeds read their multiplier and pause flag from.
// Address: docs.base.org "List Tokenized Stocks" (Contract Addresses). ABI: the Sourcify-verified source of that address (see docs/base/reference-prices.md);
// the docs describe "both values for a token in one call" but do not quote the signature. selector 0xd4197e82 = keccak("getOracleParams(address)").
export const ONCHAIN_REGISTRY_ADDRESS: Address = "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD";
const registryAbi = parseAbi(["function getOracleParams(address token) view returns (uint256 multiplier, bool paused)"]);
export const PAUSED_TEXT = "reference paused during a corporate action (registry flag)";
export const PAUSE_UNREADABLE_TEXT = "pause flag unavailable";

// ---- US market hours (America/New_York, Mon-Fri 09:30-16:00, NYSE full-day holidays; early closes at 13:00 are NOT modelled) ----
const nth = (year: number, month: number, weekday: number, n: number) => {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
};
const lastWeekday = (year: number, month: number, weekday: number) => {
  const last = new Date(Date.UTC(year, month, 0));
  return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
};
function easter(year: number): [number, number] {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}
/** Date of a fixed-day holiday as observed: Saturday -> Friday, Sunday -> Monday. */
function observed(year: number, month: number, day: number): [number, number] {
  const d = new Date(Date.UTC(year, month - 1, day));
  const wd = d.getUTCDay();
  if (wd === 6) d.setUTCDate(day - 1);
  if (wd === 0) d.setUTCDate(day + 1);
  return [d.getUTCMonth() + 1, d.getUTCDate()];
}
/** True on an NYSE full-day holiday. New Year's Day on a Saturday is not observed on the Friday (NYSE rule). */
export function isUsMarketHoliday(year: number, month: number, day: number): boolean {
  const is = ([m, d]: [number, number]) => m === month && d === day;
  const ny = new Date(Date.UTC(year, 0, 1)).getUTCDay() === 6 ? null : observed(year, 1, 1);
  const goodFriday = (() => {
    const [m, d] = easter(year);
    const g = new Date(Date.UTC(year, m - 1, d - 2));
    return [g.getUTCMonth() + 1, g.getUTCDate()] as [number, number];
  })();
  return (
    (ny !== null && is(ny)) ||
    is([1, nth(year, 1, 1, 3)]) ||
    is([2, nth(year, 2, 1, 3)]) ||
    is(goodFriday) ||
    is([5, lastWeekday(year, 5, 1)]) ||
    is(observed(year, 6, 19)) ||
    is(observed(year, 7, 4)) ||
    is([9, nth(year, 9, 1, 1)]) ||
    is([11, nth(year, 11, 4, 4)]) ||
    is(observed(year, 12, 25))
  );
}

const nyParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" });
function nyClock(at: Date) {
  const p = Object.fromEntries(nyParts.formatToParts(at).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), minutes: Number(p.hour) * 60 + Number(p.minute), weekday: String(p.weekday) };
}
/** True while the US cash market is open (09:30 to 16:00 New York time, Mon-Fri, not a holiday). */
export function isUsMarketOpen(at: Date): boolean {
  const c = nyClock(at);
  if (c.weekday === "Sat" || c.weekday === "Sun") return false;
  if (isUsMarketHoliday(c.year, c.month, c.day)) return false;
  return c.minutes >= 9 * 60 + 30 && c.minutes < 16 * 60;
}
/** "Thu 11 Dec 2026, 14:35 ET" (New York time, so the owner reads the same clock as the market). */
export function humanNy(at: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ET`;
}

// ---- one price ----
const unavailable = (symbol: string, why: string): ReferencePrice => ({ symbol, price: null, updatedAt: null, state: "unavailable", paused: null, text: `reference price unavailable (${why})` });

/**
 * Pure: the display state of a feed reading. unavailable is decided before this. Order: registry pause flag true -> stale (corporate action);
 * older than 4 days -> stale; outside US market hours -> closed; else open. paused === null means the flag could not be read: the 4-day rule
 * still decides and the text says the pause read was unavailable.
 */
export function classify(symbol: string, price: number, updatedAtSec: number, now: Date, paused: boolean | null = null): ReferencePrice {
  const updated = new Date(updatedAtSec * 1000);
  const iso = updated.toISOString().replace(".000Z", "Z");
  const human = humanNy(updated);
  const note = paused === null ? `; ${PAUSE_UNREADABLE_TEXT}` : "";
  if (paused === true) return { symbol, price, updatedAt: iso, state: "stale", paused, text: `${PAUSED_TEXT}, last update ${human}` };
  if (now.getTime() - updated.getTime() > STALE_AFTER_MS) return { symbol, price, updatedAt: iso, state: "stale", paused, text: `stale, last update ${human}${note}` };
  if (!isUsMarketOpen(now)) return { symbol, price, updatedAt: iso, state: "closed", paused, text: `market closed, last close ${human}${note}` };
  return { symbol, price, updatedAt: iso, state: "open", paused, text: `market open, updated ${human}${note}` };
}

/** Maps each real symbol to its NAV feed: API list gives the token contract, the API's /nav-feeds gives the feed for that contract. */
export interface FeedSources {
  listStocks(): Promise<TokenizedStock[]>;
  navFeeds(): Promise<Map<string, Address>>;
}

async function fetchNavFeeds(url: string, get: typeof fetch): Promise<Map<string, Address>> {
  const feeds = new Map<string, Address>();
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const u = new URL(`${url.replace(/\/$/, "")}/nav-feeds`);
    u.searchParams.set("page_size", "500");
    if (token) u.searchParams.set("page_token", token);
    const res = await get(u, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`nav-feeds HTTP ${res.status}`);
    const body = (await res.json()) as { nav_feeds?: { contract_address?: string; nav_feed_address?: string }[]; next_page_token?: string | null };
    for (const f of body.nav_feeds ?? []) if (f.contract_address && f.nav_feed_address && /^0x[0-9a-fA-F]{40}$/.test(f.nav_feed_address)) feeds.set(f.contract_address.toLowerCase(), f.nav_feed_address as Address);
    token = body.next_page_token || undefined;
    if (!token) break;
  }
  return feeds;
}

/** Reads the registry's pause flag for a token (eth_call getOracleParams). null on any failure or an unexpected shape; never throws. */
async function readPaused(client: ReferenceClient, token: Address, log: (m: string) => void, symbol: string): Promise<boolean | null> {
  try {
    const out = await client.readContract({ address: ONCHAIN_REGISTRY_ADDRESS, abi: registryAbi, functionName: "getOracleParams", args: [token] });
    if (Array.isArray(out) && out.length === 2 && typeof out[1] === "boolean") return out[1];
    log(`${symbol}: registry getOracleParams(${token}) returned an unexpected shape.`);
  } catch (e) {
    log(`${symbol}: registry pause read failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return null;
}

export interface ReferenceOptions {
  client?: ReferenceClient;
  sources?: FeedSources;
  fetch?: typeof fetch;
  apiUrl?: string;
  rpcUrl?: string;
  now?: () => Date;
  log?: (msg: string) => void;
  symbols?: readonly string[];
}

/** The default read-only mainnet client: created with the Base mainnet chain, http transport, no account. */
export function mainnetReadClient(rpcUrl = process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org"): ReferenceClient {
  return createPublicClient({ chain: base, transport: http(rpcUrl) }) as unknown as ReferenceClient;
}

/** Reads the reference price of each real stock. Never throws: any failure is a state "unavailable" for that symbol, logged with what was found. */
export async function getReferencePrices(opts: ReferenceOptions = {}): Promise<ReferencePrice[]> {
  const symbols = opts.symbols ?? REFERENCE_SYMBOLS;
  const log = opts.log ?? ((m: string) => console.warn(`[reference-price] ${m}`));
  const now = opts.now ?? (() => new Date());
  const client = opts.client ?? mainnetReadClient(opts.rpcUrl);
  const apiUrl = opts.apiUrl ?? process.env.TOKENIZED_STOCKS_API_URL ?? TOKENIZED_STOCKS_API_URL;
  const get = opts.fetch ?? fetch;
  const sources: FeedSources = opts.sources ?? { listStocks: () => listTokenizedStocks({ url: apiUrl, fetch: get }), navFeeds: () => fetchNavFeeds(apiUrl, get) };
  const all = (why: string) => symbols.map((s) => unavailable(s, why));

  try {
    const id = await client.getChainId();
    if (id !== BASE_MAINNET_ID) {
      log(`client is on chain ${id}, not ${BASE_MAINNET_ID} (Base mainnet). Refusing to read.`);
      return all("wrong chain");
    }
  } catch (e) {
    log(`chain id check failed: ${e instanceof Error ? e.message : String(e)}`);
    return all("rpc down");
  }

  let stocks: TokenizedStock[];
  let feeds: Map<string, Address>;
  try {
    [stocks, feeds] = await Promise.all([sources.listStocks(), sources.navFeeds()]);
  } catch (e) {
    log(`Coinbase API unreachable: ${e instanceof Error ? e.message : String(e)}`);
    return all("stock list down");
  }

  return Promise.all(
    symbols.map(async (symbol): Promise<ReferencePrice> => {
      const stock = stocks.find((s) => s.symbol.replace(/c$/, "") === symbol);
      if (!stock) {
        log(`${symbol}: not in the Tokenized Stocks API list.`);
        return unavailable(symbol, "not listed");
      }
      const feed = feeds.get(stock.contract_address.toLowerCase());
      if (!feed) {
        log(`${symbol}: API lists ${stock.symbol} at ${stock.contract_address} but /nav-feeds has no feed for it.`);
        return unavailable(symbol, "no feed");
      }
      try {
        const read = (functionName: string) => client.readContract({ address: feed, abi: feedAbi, functionName });
        const [decimals, description, round, paused] = await Promise.all([read("decimals"), read("description"), read("latestRoundData"), readPaused(client, stock.contract_address, log, symbol)]);
        // Do not trust the API's mapping alone: the feed must call itself the same stock.
        if (typeof description !== "string" || !new RegExp(`\\b${symbol}\\b`, "i").test(description)) {
          log(`${symbol}: feed ${feed} describes itself as ${JSON.stringify(description)}, not this stock.`);
          return unavailable(symbol, "feed mismatch");
        }
        const [, answer, , updatedAt] = round as readonly [bigint, bigint, bigint, bigint, bigint];
        const dec = Number(decimals);
        if (!Number.isInteger(dec) || dec < 0 || dec > 36 || answer <= 0n || updatedAt <= 0n) {
          log(`${symbol}: feed ${feed} gave decimals ${String(decimals)}, answer ${String(answer)}, updatedAt ${String(updatedAt)}.`);
          return unavailable(symbol, "bad feed data");
        }
        // The feed value is the NAV per token (total-return: underlying price x multiplier is already inside it, Base docs "Price Feeds"). The multiplier is NOT applied again.
        return classify(symbol, Number(answer) / 10 ** dec, Number(updatedAt), now(), paused);
      } catch (e) {
        log(`${symbol}: feed ${feed} read failed: ${e instanceof Error ? e.message : String(e)}`);
        return unavailable(symbol, "feed read failed");
      }
    }),
  );
}

/** A reader that caches the answer (including failures) for ~60 s and shares one in-flight read. */
export function createReferencePriceReader(opts: ReferenceOptions & { ttlMs?: number } = {}): () => Promise<ReferencePrice[]> {
  const ttl = opts.ttlMs ?? REFERENCE_CACHE_MS;
  const clock = opts.now ?? (() => new Date());
  let cached: { at: number; value: ReferencePrice[] } | undefined;
  let inflight: Promise<ReferencePrice[]> | undefined;
  return async () => {
    if (cached && clock().getTime() - cached.at < ttl) return cached.value;
    inflight ??= getReferencePrices(opts)
      .then((value) => {
        cached = { at: clock().getTime(), value };
        return value;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  };
}
