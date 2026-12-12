import { getPool, getToken, NoPoolError } from "@alter/chain";
import { formatEther } from "viem";

// Spot price of a token's Uniswap V2 ETH (WETH) pool on Base Sepolia, from the pair's reserves, with the pool's ETH side.
// A token with no pool, or an empty one, answers 404 with `noPool: true`; an address that is not an ERC-20 answers 404.
export const dynamic = "force-dynamic";

const TOKEN = /^0x[0-9a-fA-F]{40}$/;
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: Request) {
  const token = (new URL(req.url).searchParams.get("token") ?? "").toLowerCase();
  if (!TOKEN.test(token)) return Response.json({ error: "token must be a stock address like 0x4200000000000000000000000000000000000006" }, { status: 400 });
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < CACHE_MS) return Response.json(hit.body);
  let info;
  try {
    info = await getToken(token);
  } catch {
    return Response.json({ error: `Base Sepolia has no stock at ${token}.` }, { status: 404 });
  }
  try {
    const pool = await getPool(token);
    if (pool.reserveEth === 0n || pool.reserveToken === 0n) return Response.json({ error: `The ${info.symbol} pool is empty.`, symbol: info.symbol, noPool: true }, { status: 404 });
    const body = {
      token,
      symbol: info.symbol,
      decimals: info.decimals,
      priceEth: pool.priceEth,
      poolEth: Number(formatEther(pool.reserveEth)),
      at: new Date().toISOString(),
    };
    if (cache.size > 100) cache.clear();
    cache.set(token, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    if (err instanceof NoPoolError) return Response.json({ error: `Uniswap has no ETH pool for ${info.symbol}.`, symbol: info.symbol, noPool: true }, { status: 404 });
    console.error("tokens/price", token, err instanceof Error ? err.message.split("\n")[0] : String(err));
    return Response.json({ error: `Could not read the ${info.symbol} pool just now. Try again in a moment.` }, { status: 502 });
  }
}
