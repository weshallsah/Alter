import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";
import { readDemoTokens } from "./demo-tokens.js";

export interface StockResult {
  /** The real stock's ticker, e.g. "AAPL". */
  ticker: string;
  name: string;
  iconUrl?: string;
  /** The Base Sepolia test stock for this ticker, when Alter has deployed one. Only these can be traded here. */
  testnetAddress?: string;
  testnetSymbol?: string;
}

const CATALOG_URL = "https://api.coinbase.com/v1/tokenized-stocks";
const TTL_MS = 10 * 60_000;
let cache: { at: number; rows: Array<{ ticker: string; name: string; iconUrl?: string }> } | undefined;

/** Coinbase's tokenized-stock list (public, no key), cached 10 minutes. Symbols are the ticker plus "c": AAPLc. */
export async function fetchCatalog(fetcher: typeof fetch = fetch): Promise<Array<{ ticker: string; name: string; iconUrl?: string }>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  const tokens: Array<{ symbol?: unknown; name?: unknown; icon_url?: unknown }> = [];
  let page = "";
  // One page holds about 500 stocks; follow the page token in case the list grows.
  for (let i = 0; i < 5; i++) {
    const res = await fetcher(`${CATALOG_URL}?page_size=1000${page ? `&page_token=${encodeURIComponent(page)}` : ""}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`catalog ${res.status}`);
    const part = (await res.json()) as { tokens?: typeof tokens; next_page_token?: string };
    tokens.push(...(part.tokens ?? []));
    if (!part.next_page_token) break;
    page = part.next_page_token;
  }
  const body = { tokens };
  const rows = (body.tokens ?? [])
    .filter((t) => typeof t.symbol === "string" && typeof t.name === "string")
    .map((t) => ({
      ticker: (t.symbol as string).replace(/c$/, ""),
      name: (t.name as string).replace(/\s*\(Coinbase Tokenized Stock\)\s*$/i, ""),
      ...(typeof t.icon_url === "string" ? { iconUrl: t.icon_url } : {}),
    }));
  cache = { at: Date.now(), rows };
  return rows;
}

/** Search the catalog by name or ticker; our test stocks come first so they are always one click away. */
export function searchStocks(
  catalog: Array<{ ticker: string; name: string; iconUrl?: string }>,
  demo: Array<{ symbol: string; address: string }>,
  q: string,
  limit = 20,
): StockResult[] {
  const byTicker = new Map(demo.map((d) => [d.symbol.replace(/^t/, ""), d]));
  const rows: StockResult[] = catalog.map((c) => {
    const d = byTicker.get(c.ticker);
    return { ...c, ...(d ? { testnetAddress: d.address, testnetSymbol: d.symbol } : {}) };
  });
  // A test stock the catalog does not list still shows up.
  for (const [ticker, d] of byTicker) if (!rows.some((r) => r.ticker === ticker)) rows.push({ ticker, name: ticker, testnetAddress: d.address, testnetSymbol: d.symbol });
  const needle = q.trim().toLowerCase();
  const hits = needle ? rows.filter((r) => r.name.toLowerCase().includes(needle) || r.ticker.toLowerCase().startsWith(needle)) : rows;
  return hits.sort((a, b) => Number(!!b.testnetAddress) - Number(!!a.testnetAddress) || a.name.localeCompare(b.name)).slice(0, limit);
}

/** GET /stocks?q=: search stocks by name. Public, no session. Falls back to the test stocks if Coinbase's list is unreachable. */
export const stockRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/stocks", async (req) => {
    const q = String((req.query as { q?: unknown }).q ?? "").slice(0, 60);
    const demo = deps.demoTokens ? deps.demoTokens() : readDemoTokens();
    let catalog: Awaited<ReturnType<typeof fetchCatalog>> = [];
    try {
      catalog = deps.stockCatalog ? await deps.stockCatalog() : await fetchCatalog();
    } catch {
      /* offline: only the test stocks */
    }
    return { stocks: searchStocks(catalog, demo, q) };
  });
};
