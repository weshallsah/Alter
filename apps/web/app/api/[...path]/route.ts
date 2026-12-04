import { apiBaseUrl } from "@/lib/api";

// Browser -> this Next.js server -> the API. The browser never talks to the
// API directly, so the API can stay bound to localhost / the compose network.
export const dynamic = "force-dynamic";

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = `${apiBaseUrl()}/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`;
  const init: RequestInit = { method: req.method, cache: "no-store", signal: AbortSignal.timeout(60_000) };

  if (req.method !== "GET") {
    // Changes must come from this dashboard as JSON. A form on another site
    // cannot send this content type, or this fetch-site value, without CORS.
    const site = req.headers.get("sec-fetch-site");
    const isJson = (req.headers.get("content-type") ?? "").startsWith("application/json");
    if (!isJson || (site !== null && site !== "same-origin")) {
      return Response.json({ error: "Requests that change something must come from the dashboard." }, { status: 403 });
    }
    init.body = await req.text();
    init.headers = { "content-type": "application/json" };
  }

  try {
    const res = await fetch(url, init);
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
  } catch {
    return Response.json({ error: "The API is not reachable. Is it running?" }, { status: 502 });
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT };
