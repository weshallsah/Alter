"use client";

// STUB (stage 3 gate). docs/exits/contract.md §6 ExitPlanCard. Stage 7 replaces the body.
import type { ExitPlan } from "@/lib/types"; // stage 7 mirrors ExitPlan in lib/types.ts (§6)
import type { PendingArm } from "@/components/arm/arm-tray";

/** What the owner did with a plan here. */
export type ExitDone = "armed" | "dismissed";

export interface ExitPlanCardProps {
  plan: ExitPlan;
  done?: ExitDone;
  onDone(tokenId: string, what: ExitDone, cardIds?: string[]): void;
  pending?: PendingArm | null;
  onPending(p: PendingArm | null): void;
  compact?: boolean;
}

export function ExitPlanCard(_props: ExitPlanCardProps): never {
  throw new Error("not implemented: ExitPlanCard");
}
