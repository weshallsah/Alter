import { apiBaseUrl } from "@/lib/api";

// The catch-all proxy buffers its answer; chat streams, so it has its own pass-through.
export const dynamic = "force-dynamic";

function headersFrom(req: Request): Record<string, string> {
  const cookie = req.headers.get("cookie");
  return cookie ? { cookie } : {};
}

export async function GET(req: Request) {
  try {
    const res = await fetch(`${apiBaseUrl()}/chat`, { headers: headersFrom(req), cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
  } catch {
    return Response.json({ error: "The API is not reachable. Is it running?" }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  const isJson = (req.headers.get("content-type") ?? "").startsWith("application/json");
  if (!isJson || (site !== null && site !== "same-origin")) {
    return Response.json({ error: "Requests that change something must come from the dashboard." }, { status: 403 });
  }
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl()}/chat`, {
      method: "POST",
      headers: { ...headersFrom(req), "content-type": "application/json" },
      body: await req.text(),
      cache: "no-store",
      // Stopping in the browser aborts this request, which aborts the model call upstream.
      signal: req.signal,
    });
  } catch {
    return Response.json({ error: "The API is not reachable. Is it running?" }, { status: 502 });
  }
  if (!(res.headers.get("content-type") ?? "").startsWith("text/event-stream") || !res.body) {
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
  }
  return new Response(res.body, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
