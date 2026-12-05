"use client";

import { useEffect, useState } from "react";

const RATE_URL = "https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate";
const TTL_MS = 5 * 60_000;

// Testnet's exchange-rate file mirrors mainnet's, so this is the real HBAR price.
let cache: { at: number; usd: number } | null = null;
let inflight: Promise<number> | null = null;

/** USD per HBAR from the mirror's exchange-rate file: cent_equivalent / hbar_equivalent / 100. */
export async function fetchUsdRate(): Promise<number> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.usd;
  inflight ??= (async () => {
    try {
      const res = await fetch(RATE_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`The exchange rate could not be read (HTTP ${res.status}).`);
      const body = (await res.json()) as { current_rate?: { cent_equivalent?: number; hbar_equivalent?: number } };
      const cents = body.current_rate?.cent_equivalent;
      const hbars = body.current_rate?.hbar_equivalent;
      if (!cents || !hbars) throw new Error("The exchange rate came back empty.");
      const usd = cents / hbars / 100;
      cache = { at: Date.now(), usd };
      return usd;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export interface UsdRate {
  /** USD for one HBAR; null until read, or when it can't be. */
  usdPerHbar: number | null;
  error: string | null;
}

/** HBAR to USD, read from the Hedera mirror and kept for 5 minutes. */
export function useUsdRate(): UsdRate {
  const [state, setState] = useState<UsdRate>(() => ({ usdPerHbar: cache?.usd ?? null, error: null }));
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchUsdRate().then(
        (usd) => alive && setState({ usdPerHbar: usd, error: null }),
        (err: Error) => alive && setState((s) => ({ ...s, error: err.message })),
      );
    void load();
    const t = setInterval(load, TTL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return state;
}

/** $12.08, $0.42, $0.0042 under a cent, $12,087 from ten thousand. */
export function formatUsd(n: number, opts: { sign?: boolean } = {}): string {
  if (!Number.isFinite(n)) return "–";
  const abs = Math.abs(n);
  const digits = abs === 0 ? 2 : abs < 0.01 ? 4 : abs >= 10_000 ? 0 : 2;
  const text = abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n < 0 ? "-" : opts.sign && n > 0 ? "+" : "";
  return `${sign}$${text}`;
}

/** HBAR to a USD string, or null while the rate is unknown. */
export const usdOf = (hbar: number, rate: number | null): string | null => (rate === null ? null : formatUsd(hbar * rate));
