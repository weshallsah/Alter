/** The browser's IP: the first hop of x-forwarded-for, which Vercel overwrites so a client cannot forge it. */
function clientIpOf(req: Request): string | null {
  const first = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim();
  return first || req.headers.get("x-real-ip")?.trim() || null;
}

/** Headers every server-side call to the api carries: the proxy secret, the client IP and the session cookie. */
export function proxyHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  if (process.env.PROXY_SECRET) headers["x-alter-proxy"] = process.env.PROXY_SECRET;
  const ip = clientIpOf(req);
  if (ip) headers["x-alter-client-ip"] = ip;
  const cookie = req.headers.get("cookie");
  if (cookie) headers.cookie = cookie;
  return headers;
}
