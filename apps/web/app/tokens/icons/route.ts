import { buildIconIndex, EMPTY_INDEX, type IconIndex, type SaucerToken } from "@/lib/token-icons";

// Logos for every token SaucerSwap's testnet list has one for, as { byId, bySymbol } (see lib/token-icons).
// Read once and kept for hours: logos rarely change, and the list is ~800 tokens. If SaucerSwap is down the
// answer is the last good index, or an empty one, so the page shows coins instead of breaking.
export const dynamic = "force-dynamic";

const LIST_URL = process.env.SAUCERSWAP_TOKENS_URL ?? "https://test-api.saucerswap.finance/tokens";
const CACHE_MS = 6 * 60 * 60_000;
const RETRY_MS = 60_000;

let cached: { at: number; ttl: number; body: IconIndex } | null = null;

export async function GET() {
  if (cached && Date.now() - cached.at < cached.ttl) return Response.json(cached.body);
  try {
    const res = await fetch(LIST_URL, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) throw new Error(`SaucerSwap answered ${res.status}`);
    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) throw new Error("SaucerSwap's token list is not a list");
    cached = { at: Date.now(), ttl: CACHE_MS, body: buildIconIndex(list as SaucerToken[]) };
  } catch {
    // Keep the last good index; try again in a minute rather than on every request.
    cached = { at: Date.now(), ttl: RETRY_MS, body: cached?.body ?? EMPTY_INDEX };
  }
  return Response.json(cached.body);
}
