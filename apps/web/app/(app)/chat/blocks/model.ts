// Pure parts of the chat blocks: typed amounts, the replay line, the vault's trading word.

import type { FoundHabit, VaultView } from "../../../../lib/types";
import { ethText, parseEth } from "../../../../lib/vault-calls";

/** The amount the owner typed, checked as the wallet trays check it; null while the field is empty. */
export function readAmount(text: string, max: number | null): { eth: string; value: number } | { error: string } | null {
  if (!text.trim()) return null;
  const p = parseEth(text);
  if ("error" in p) return p;
  if (max !== null && p.value > max) return { error: `The vault holds ${ethText(max)} ETH.` };
  return p;
}

/** The replay in one plain line: counts only, never a price or a profit. */
export function replayLine(r: FoundHabit["replay"]): string {
  if (!r) return "No replay: there was no price history to run it on.";
  const fires = `Replayed, it would have fired ${r.fired} time${r.fired === 1 ? "" : "s"}`;
  return r.realTrades ? `${fires}, ${r.coincided} with your own ${r.realTrades} buys.` : `${fires}.`;
}

/** What the agent may do from the vault right now. */
export function tradingWord(view: Pick<VaultView, "paused" | "agent">): "Live" | "Paused" | "No agent key" {
  return view.paused ? "Paused" : view.agent ? "Live" : "No agent key";
}
