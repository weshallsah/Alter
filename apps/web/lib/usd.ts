"use client";

import { useEffect, useState } from "react";
import { MIRROR_URL } from "@/lib/wallet/config";

const TEN_MIN = 10 * 60_000;

/** A mirror read shared by every hook that asks, refreshed at most every ten minutes. */
function shared<T>(path: string, parse: (body: unknown) => T | null) {
  let value: T | null = null;
  let at = 0;
  let pending: Promise<T | null> | null = null;
  return {
    peek: () => value,
    load(): Promise<T | null> {
      if (value !== null && Date.now() - at < TEN_MIN) return Promise.resolve(value);
      pending ??= fetch(`${MIRROR_URL}${path}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body) => {
          const next = body ? parse(body) : null;
          if (next !== null) {
            value = next;
            at = Date.now();
          }
          return value;
        })
        .catch(() => value)
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

function useShared<T>(source: ReturnType<typeof shared<T>>): T | null {
  const [value, setValue] = useState<T | null>(source.peek);
  useEffect(() => {
    let alive = true;
    void source.load().then((v) => alive && v !== null && setValue(v));
    return () => {
      alive = false;
    };
  }, [source]);
  return value;
}

/** USD per HBAR from the mirror's exchange rate: cent_equivalent / hbar_equivalent cents per HBAR. */
export function parseUsdRate(body: unknown): number | null {
  const rate = (body as { current_rate?: { cent_equivalent?: number; hbar_equivalent?: number } } | null)?.current_rate;
  if (!rate?.cent_equivalent || !rate.hbar_equivalent) return null;
  return rate.cent_equivalent / rate.hbar_equivalent / 100;
}

const usdRate = shared("/api/v1/network/exchangerate", parseUsdRate);

/** USD per HBAR, or null until the mirror answers. */
export function useUsdRate(): number | null {
  return useShared(usdRate);
}

/** Tinybar per gas for a contract call, from the mirror's fee schedule. */
export function parseGasPrice(body: unknown): number | null {
  const fees = (body as { fees?: { gas?: number; transaction_type?: string }[] } | null)?.fees;
  const gas = fees?.find((f) => f.transaction_type === "ContractCall")?.gas;
  return typeof gas === "number" && gas > 0 ? gas : null;
}

const gasPrice = shared("/api/v1/network/fees", parseGasPrice);

export function useGasPrice(): number | null {
  return useShared(gasPrice);
}

/** "$12.08", and small amounts to two significant figures ("$0.0085"). */
export function usdText(usd: number): string {
  if (!Number.isFinite(usd)) return "–";
  if (usd === 0) return "$0";
  if (Math.abs(usd) < 0.01) return `$${Number(usd.toPrecision(2))}`;
  return usd.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
