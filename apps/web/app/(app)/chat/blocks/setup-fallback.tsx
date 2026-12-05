"use client";

import { useState } from "react";
import type { Block, SetupReason } from "../chat-lib";
import { FundsBlock } from "./funds-block";

/** A block that needs a vault, opened with none: it shows the vault setup in its place, never a refusal. */
/** The caller keeps it while its tray is open, so the new vault does not swap it out mid-flow. */
export function SetupFallback({ id, reason, onOpenChange }: { id: string; reason: SetupReason; onOpenChange: (open: boolean) => void }) {
  const [block, setBlock] = useState<Extract<Block, { type: "vault_setup" }>>({ type: "vault_setup", id, reason, amount: null, perTrade: null, daily: null });
  return <FundsBlock block={block} update={(fn) => setBlock((b) => fn(b) as typeof b)} onSetupOpen={onOpenChange} />;
}
