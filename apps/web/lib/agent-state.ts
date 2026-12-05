import type { Status } from "@/lib/types";

/** Agent state in a few words, worst first. */
export function agentState(s: Status | null): { text: string; tone: "ok" | "warn" | "bad" } {
  if (!s) return { text: "Connecting…", tone: "warn" };
  const w = s.worker;
  if (!w) return { text: "Not started", tone: "bad" };
  if (w.configured === false) return { text: "Idle: not configured", tone: "bad" };
  if (w.secondsAgo > 30) return { text: `No check-in for ${w.secondsAgo}s`, tone: "bad" };
  if (w.agentKey?.state === "revoked") return { text: "Stopped: key revoked", tone: "bad" };
  if (w.agentKey?.state === "other") return { text: "Stopped: key moved", tone: "bad" };
  if (s.wallet?.paused) return { text: "Paused", tone: "warn" };
  return { text: `Running · ${w.armedCards ?? 0} armed card${w.armedCards === 1 ? "" : "s"}`, tone: "ok" };
}
