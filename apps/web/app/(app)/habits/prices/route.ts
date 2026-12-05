import { readPoolPriceSeries } from "@alter/chain";

// Read-only pool prices for the replay chart; the api's /habits does not return its price series yet.
export const dynamic = "force-dynamic";

const TOKEN = /^0\.0\.\d+$/;
const MAX_RANGE_MS = 7 * 86_400_000;
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const token = q.get("token") ?? "";
  const network = q.get("network") === "mainnet" ? "mainnet" : "testnet";
  const from = Date.parse(q.get("from") ?? "");
  const to = Date.parse(q.get("to") ?? "");
  if (!TOKEN.test(token)) return Response.json({ error: "token must be a Hedera token ID like 0.0.1234" }, { status: 400 });
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    return Response.json({ error: "from and to must be ISO times, from before to" }, { status: 400 });
  }
  if (to - from > MAX_RANGE_MS) return Response.json({ error: "the range can be at most 7 days" }, { status: 400 });

  const key = `${network}:${token}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return Response.json(hit.body);

  try {
    const series = await readPoolPriceSeries(token, network, { from: new Date(from), to: new Date(to) });
    const body = { token, network, points: series.points, truncated: series.truncated, from: series.from, to: series.to };
    if (cache.size > 100) cache.clear();
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return Response.json({ error: `Could not read the pool prices of ${token} on ${network}: ${why}` }, { status: 502 });
  }
}
