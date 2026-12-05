import { findPair, getToken, MirrorError, NoPoolError, pairAbi, readContract, spotPrice } from "@alter/chain";

// Spot price of a token's SaucerSwap V1 HBAR pool on testnet, from the pair's reserves, with the pool's HBAR side.
// A token with no pool, or an empty one, answers 404 with `noPool: true`; a token Hedera doesn't know answers 404.
export const dynamic = "force-dynamic";

const TOKEN = /^0\.0\.\d+$/;
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!TOKEN.test(token)) return Response.json({ error: "token must be a Hedera token ID like 0.0.1234" }, { status: 400 });
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < CACHE_MS) return Response.json(hit.body);
  let info;
  try {
    info = await getToken(token, "testnet");
  } catch (err) {
    if (err instanceof MirrorError && err.status === 404) return Response.json({ error: `Hedera testnet has no token ${token}.` }, { status: 404 });
    return Response.json({ error: `Could not read token ${token} from Hedera.` }, { status: 502 });
  }
  try {
    const { pair, hbarIsToken0 } = await findPair(info, "testnet");
    const [r0, r1] = (await readContract(pair, pairAbi, "getReserves", [], "testnet")) as [bigint, bigint, number];
    const reserveHbar = hbarIsToken0 ? r0 : r1;
    const reserveToken = hbarIsToken0 ? r1 : r0;
    if (reserveHbar === 0n || reserveToken === 0n) return Response.json({ error: `The ${info.symbol} pool is empty.`, symbol: info.symbol, noPool: true }, { status: 404 });
    const body = {
      token,
      symbol: info.symbol,
      decimals: info.decimals,
      priceHbar: spotPrice(reserveHbar, reserveToken, info.decimals),
      poolHbar: Number(reserveHbar) / 1e8,
      at: new Date().toISOString(),
    };
    if (cache.size > 100) cache.clear();
    cache.set(token, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    if (err instanceof NoPoolError) return Response.json({ error: `SaucerSwap has no HBAR pool for ${info.symbol}.`, symbol: info.symbol, noPool: true }, { status: 404 });
    const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return Response.json({ error: `Could not read the ${token} pool: ${why}` }, { status: 502 });
  }
}
