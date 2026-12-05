import { apiBaseUrl } from "@/lib/api";

// Browser -> this Next.js server -> the API. The browser never talks to the
// API directly, so the API can stay bound to localhost / the compose network.
export const dynamic = "force-dynamic";

/** The browser's IP: the first hop of x-forwarded-for, which Vercel overwrites so a client cannot forge it. */
function clientIpOf(req: Request): string | null {
  const first = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim();
  return first || req.headers.get("x-real-ip")?.trim() || null;
}

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = `${apiBaseUrl()}/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`;
  // The api answers only requests carrying PROXY_SECRET, and rate-limits on the client IP sent with it.
  const headers: Record<string, string> = {};
  if (process.env.PROXY_SECRET) headers["x-alter-proxy"] = process.env.PROXY_SECRET;
  const ip = clientIpOf(req);
  if (ip) headers["x-alter-client-ip"] = ip;
  const cookie = req.headers.get("cookie");
  if (cookie) headers.cookie = cookie;
  const init: RequestInit = { method: req.method, cache: "no-store", headers, signal: AbortSignal.timeout(path[0] === "vault" ? 180_000 : 60_000) };
  // A vault deploy waits up to 120 s for its receipt plus mirror retries.

  if (req.method !== "GET") {
    // Changes must come from this dashboard as JSON. A form on another site
    // cannot send this content type, or this fetch-site value, without CORS.
    const site = req.headers.get("sec-fetch-site");
    const isJson = (req.headers.get("content-type") ?? "").startsWith("application/json");
    if (!isJson || (site !== null && site !== "same-origin")) {
      return Response.json({ error: "Requests that change something must come from the dashboard." }, { status: 403 });
    }
    init.body = await req.text();
    headers["content-type"] = "application/json";
  }

  try {
    const res = await fetch(url, init);
    const out = new Headers({ "content-type": "application/json" });
    // The session cookie is set and cleared by the API; pass it through untouched.
    for (const c of res.headers.getSetCookie()) out.append("set-cookie", c);
    return new Response(await res.text(), { status: res.status, headers: out });
  } catch (err) {
    if ((err as Error).name === "TimeoutError") {
      return Response.json({ error: "This is taking longer than usual. It may still finish; check again in a minute." }, { status: 504 });
    }
    return Response.json({ error: "The API is not reachable. Is it running?" }, { status: 502 });
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT };
