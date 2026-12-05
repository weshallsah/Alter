import { findPair, getToken, pairAbi, readContract, spotPrice } from "@alter/chain";

// Spot price of a token's SaucerSwap V1 HBAR pool on testnet, from the pair's reserves.
export const dynamic = "force-dynamic";

const TOKEN = /^0\.0\.\d+$/;
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!TOKEN.test(token)) return Response.json({ error: "token must be a Hedera token ID like 0.0.1234" }, { status: 400 });
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < CACHE_MS) return Response.json(hit.body);
  try {
    const info = await getToken(token, "testnet");
    const { pair, hbarIsToken0 } = await findPair(info, "testnet");
    const [r0, r1] = (await readContract(pair, pairAbi, "getReserves", [], "testnet")) as [bigint, bigint, number];
    const reserveHbar = hbarIsToken0 ? r0 : r1;
    const reserveToken = hbarIsToken0 ? r1 : r0;
    if (reserveHbar === 0n || reserveToken === 0n) return Response.json({ error: `The ${info.symbol} pool is empty.` }, { status: 404 });
    const body = { token, symbol: info.symbol, priceHbar: spotPrice(reserveHbar, reserveToken, info.decimals), at: new Date().toISOString() };
    if (cache.size > 100) cache.clear();
    cache.set(token, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return Response.json({ error: `Could not read the ${token} pool: ${why}` }, { status: 502 });
  }
}
