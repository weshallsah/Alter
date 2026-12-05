/** Base URL of the API as seen from the Next.js server (not the browser). */
export function apiBaseUrl(): string {
  return process.env.API_URL ?? "http://localhost:3001";
}
