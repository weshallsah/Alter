"use client";

// STUB (stage 3 gate). docs/exits/contract.md §6 "Change numbers" for an exit plan. Stage 7 replaces the body.
import type { ExitLegName, ExitPlan } from "@/lib/types"; // stage 7 mirrors these in lib/types.ts (§6)

export interface ExitEdits {
  takeProfitPct?: number;
  stopLossPct?: number;
  sellPct?: number;
}

export function ExitEditTray(_props: { plan: ExitPlan; arming: ExitLegName[]; edits: ExitEdits; onSave(edits: ExitEdits): void }): never {
  throw new Error("not implemented: ExitEditTray");
}
