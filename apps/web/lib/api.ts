export type ApiHealth =
  | { healthy: true; db: string }
  | { healthy: false; reason: string };

/** Base URL of the API as seen from the Next.js server (not the browser). */
export function apiBaseUrl(): string {
  return process.env.API_URL ?? "http://localhost:3001";
}

/** Ask the API for its health. Never throws: an unreachable API is reported as unhealthy. */
export async function getApiHealth(
  baseUrl: string = apiBaseUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<ApiHealth> {
  try {
    const res = await fetchImpl(`${baseUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const body = (await res.json()) as { status?: string; db?: string };
    if (res.ok && body.status === "ok") return { healthy: true, db: body.db ?? "unknown" };
    return { healthy: false, reason: `API answered ${res.status} (${body.status ?? "no status"})` };
  } catch {
    return { healthy: false, reason: "API is unreachable" };
  }
}
