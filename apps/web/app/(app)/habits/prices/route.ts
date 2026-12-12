import { readPoolPriceSeries } from "@alter/chain";

// Read-only pool prices for the replay chart; the api's /habits does not return its price series yet.
// TODO: no api price endpoint exists yet. When apps/api serves the worker's recorded price_points (readRecordedPrices in
// @alter/db), proxy to it here instead of reading Sync logs over RPC (the public RPC caps eth_getLogs at 200 blocks).
// Web must not import @alter/db.
export const dynamic = "force-dynamic";

const TOKEN = /^0x[0-9a-fA-F]{40}$/;
const MAX_RANGE_MS = 3 * 86_400_000;
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const token = (q.get("token") ?? "").toLowerCase();
  const from = Date.parse(q.get("from") ?? "");
  const to = Date.parse(q.get("to") ?? "");
  if (!TOKEN.test(token)) return Response.json({ error: "token must be a stock address like 0x4200000000000000000000000000000000000006" }, { status: 400 });
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    return Response.json({ error: "from and to must be ISO times, from before to" }, { status: 400 });
  }
  if (to - from > MAX_RANGE_MS) return Response.json({ error: "the range can be at most 3 days" }, { status: 400 });

  const key = `${token}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return Response.json(hit.body);

  try {
    const series = await readPoolPriceSeries(token, { from: new Date(from), to: new Date(to) });
    const body = { token, points: series.points, truncated: series.truncated, from: series.from, to: series.to };
    if (cache.size > 100) cache.clear();
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    console.error("habits/prices", token, err instanceof Error ? err.message.split("\n")[0] : String(err));
    return Response.json({ error: "Could not read the stock's prices on Base Sepolia just now. Try again in a moment." }, { status: 502 });
  }
}
