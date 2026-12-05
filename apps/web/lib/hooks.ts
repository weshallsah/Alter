/** A JSON value from sessionStorage, or null when absent, unreadable or on the server. */
export function readSession<T>(key: string): T | null {
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/** Stores a JSON value in sessionStorage; null removes it. */
export function writeSession(key: string, value: unknown): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full store: the in-memory copy still holds it for this tab.
  }
}
