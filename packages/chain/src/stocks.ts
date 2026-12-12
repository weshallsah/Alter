import type { Address } from "./env.js";

/** Coinbase's list of tokenized stocks. Base mainnet only; on Sepolia the demo deploys test tokens named after these symbols. */
export const TOKENIZED_STOCKS_API_URL = "https://api.coinbase.com/v1/tokenized-stocks";

export interface TokenizedStock {
  /** Lowercase address on Base mainnet. */
  contract_address: Address;
  symbol: string;
  name: string;
  decimals: number;
  multiplier: number;
  icon_url?: string;
  total_supply?: number;
  isin?: string;
  description?: string;
  first_mint_date?: string;
  adgm_isin?: string;
}

export interface ListStocksOptions {
  /** Default TOKENIZED_STOCKS_API_URL, or the TOKENIZED_STOCKS_API_URL env. */
  url?: string;
  fetch?: typeof fetch;
  /** Pages read at most. Default 20. */
  maxPages?: number;
}

/** One stock from the API's JSON, or null when it lacks an address, symbol, name or decimals. Pure. */
export function parseStock(raw: unknown): TokenizedStock | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const address = typeof r.contract_address === "string" && /^0x[0-9a-fA-F]{40}$/.test(r.contract_address) ? (r.contract_address.toLowerCase() as Address) : null;
  const decimals = Number(r.decimals);
  if (!address || typeof r.symbol !== "string" || typeof r.name !== "string" || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const multiplier = Number(r.multiplier);
  const stock: TokenizedStock = {
    contract_address: address,
    symbol: r.symbol,
    name: r.name,
    decimals,
    multiplier: Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1,
  };
  for (const key of ["icon_url", "isin", "description", "first_mint_date", "adgm_isin"] as const) if (typeof r[key] === "string") stock[key] = r[key];
  if (typeof r.total_supply === "number") stock.total_supply = r.total_supply;
  return stock;
}

/** Every tokenized stock, following `next_page_token` with `page_token` until the API stops giving one. */
export async function listTokenizedStocks(opts: ListStocksOptions = {}): Promise<TokenizedStock[]> {
  const base = opts.url ?? process.env.TOKENIZED_STOCKS_API_URL ?? TOKENIZED_STOCKS_API_URL;
  const get = opts.fetch ?? fetch;
  const out: TokenizedStock[] = [];
  const seenPages = new Set<string>();
  let pageToken: string | undefined;
  for (let page = 0; page < (opts.maxPages ?? 20); page++) {
    const url = new URL(base);
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const res = await get(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`tokenized stocks API: HTTP ${res.status}`);
    const body = (await res.json()) as { tokens?: unknown[]; next_page_token?: string | null };
    for (const raw of body.tokens ?? []) {
      const stock = parseStock(raw);
      if (stock) out.push(stock);
    }
    pageToken = body.next_page_token || undefined;
    if (!pageToken || seenPages.has(pageToken)) break;
    seenPages.add(pageToken);
  }
  return out;
}
