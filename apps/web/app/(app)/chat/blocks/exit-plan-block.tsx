"use client";

// STUB (stage 3 gate). docs/exits/contract.md §6 (3): the chat block of show_exit_plan. Stage 7 replaces the body.
import type { ExitPlan } from "@/lib/types"; // stage 7 mirrors ExitPlan in lib/types.ts (§6)
import type { PendingArm } from "@/components/arm/arm-tray";
import type { ExitDone } from "@/components/exits/exit-plan-card";

/** Stage 7 adds this shape to `Block` in chat-lib.ts. */
export interface ExitPlanBlockData {
  type: "exit_plan";
  id: string;
  plans: ExitPlan[];
  done?: Record<string, ExitDone>;
  pending?: Record<string, PendingArm>;
}

export function ExitPlanBlock(_props: { block: ExitPlanBlockData; update: (fn: (b: ExitPlanBlockData) => ExitPlanBlockData) => void }): never {
  throw new Error("not implemented: ExitPlanBlock");
}
