import { apiBaseUrl } from "@/lib/api";
import { proxyHeaders } from "@/lib/proxy-headers";

// The catch-all proxy buffers its answer; the agent stream is server-sent events, so it has its own pass-through.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const headers = proxyHeaders(req);
  // EventSource sends this on reconnect, so the api resumes after the last event the browser saw.
  const lastEventId = req.headers.get("last-event-id");
  if (lastEventId && /^\d{1,18}$/.test(lastEventId)) headers["last-event-id"] = lastEventId;
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl()}/agent/stream${new URL(req.url).search}`, {
      headers,
      cache: "no-store",
      // Closing the tab aborts this request, which closes the stream upstream.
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
