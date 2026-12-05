"use client";

import { useCallback, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { HabitsResponse, Network, ReplayReport } from "@/lib/types";
import { priceRange, runReplay, sameReplay, type PricePoint } from "./model";

export interface Target {
  account: string;
  network: Network;
}

export type StageState = "waiting" | "active" | "done" | "skipped" | "error";

export interface Stage {
  key: "history" | "prices" | "replay";
  label: string;
  state: StageState;
  detail: string | null;
}

export interface PriceState {
  points: PricePoint[];
  error: string | null;
  /** The api's replay of the draft, re-run here on the same prices: true when every count and fire agree. */
  agrees: boolean | null;
  clientReplay: ReplayReport | null;
}

export type Reading =
  | { phase: "idle" }
  | { phase: "reading"; target: Target; stages: Stage[] }
  | { phase: "done"; target: Target; stages: Stage[]; data: HabitsResponse; prices: Record<string, PriceState> }
  | { phase: "error"; target: Target; stages: Stage[]; error: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

function initialStages(): Stage[] {
  return [
    { key: "history", label: "Finding the swaps", state: "active", detail: null },
    { key: "prices", label: "Lining them up with token prices", state: "waiting", detail: null },
    { key: "replay", label: "Looking for a pattern", state: "waiting", detail: null },
  ];
}

async function fetchPrices(token: string, network: Network, range: { from: string; to: string }): Promise<PricePoint[]> {
  const q = new URLSearchParams({ token, network, from: range.from, to: range.to });
  const res = await fetch(`/habits/prices?${q}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { points?: PricePoint[]; error?: string } | null;
  if (!res.ok || !body?.points) throw new Error(body?.error ?? `Could not read prices (HTTP ${res.status}).`);
  return body.points;
}

/** Learn: read an account's history through the api, then the prices its replay ran on, then check the replay here. */
export function useHabitReading() {
  const [reading, setReading] = useState<Reading>({ phase: "idle" });
  const run = useRef(0);

  const read = useCallback(async (target: Target, fresh = false) => {
    const id = ++run.current;
    let stages = initialStages();
    const alive = () => id === run.current;
    const set = (key: Stage["key"], patch: Partial<Stage>) => {
      stages = stages.map((s) => (s.key === key ? { ...s, ...patch } : s));
      return stages;
    };
    setReading({ phase: "reading", target, stages });

    let data: HabitsResponse;
    try {
      const q = new URLSearchParams({ account: target.account, network: target.network, ...(fresh ? { refresh: "1" } : {}) });
      data = await api<HabitsResponse>(`/habits?${q}`);
    } catch (err) {
      if (!alive()) return;
      const error = err instanceof Error ? err.message : "Could not read the history.";
      setReading({ phase: "error", target, stages: set("history", { state: "error", detail: null }), error });
      return;
    }
    if (!alive()) return;
    const buys = data.habits.reduce((n, h) => n + h.buys.length, 0);
    set("history", { state: "done", detail: data.tradeCount === 0 ? "No swaps found" : `${plural(data.tradeCount, "swap")} found` });

    if (data.habits.length === 0) {
      set("prices", { state: "skipped", detail: null });
      set("replay", { state: "skipped", detail: null });
      setReading({ phase: "done", target, stages, data, prices: {} });
      return;
    }

    const symbols = [...new Set(data.habits.map((h) => h.tokenSymbol))];
    const label = `Lining them up with ${symbols.length === 1 ? symbols[0] : symbols.length === 2 ? symbols.join(" and ") : "token"} prices`;
    setReading({ phase: "reading", target, stages: set("prices", { state: "active", label }) });
    const prices: Record<string, PriceState> = {};
    let pointCount = 0;
    await Promise.all(
      data.habits.map(async (h) => {
        const range = priceRange(h);
        if (!range) {
          prices[h.evidenceHash] = { points: [], error: "No buys to replay.", agrees: null, clientReplay: null };
          return;
        }
        try {
          const points = await fetchPrices(h.habit.token, target.network, range);
          pointCount += points.length;
          prices[h.evidenceHash] = { points, error: null, agrees: null, clientReplay: null };
        } catch (err) {
          prices[h.evidenceHash] = { points: [], error: err instanceof Error ? err.message : "Could not read prices.", agrees: null, clientReplay: null };
        }
      }),
    );
    if (!alive()) return;
    const priceErrors = Object.values(prices).filter((p) => p.error).length;
    set("prices", {
      state: priceErrors === data.habits.length ? "error" : "done",
      detail: `${plural(pointCount, "price point")} for ${plural(data.habits.length, "token")}`,
    });
    setReading({ phase: "reading", target, stages: set("replay", { state: "active" }) });

    for (const h of data.habits) {
      const p = prices[h.evidenceHash]!;
      if (p.error) continue;
      const mine = runReplay(h, p.points, null);
      p.clientReplay = mine;
      p.agrees = h.replay ? sameReplay(mine, h.replay) : null;
    }
    set("replay", {
      state: "done",
      detail: `${plural(buys, "buy")} replayed on the price`,
    });
    setReading({ phase: "done", target, stages, data, prices });
  }, []);

  const reset = useCallback(() => {
    run.current++;
    setReading({ phase: "idle" });
  }, []);

  return { reading, read, reset };
}
