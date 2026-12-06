// Pure parts of the Arm sequence: which endpoint arms a card, the deposit call, and the checks on typed amounts.

import { renderCard } from "@alter/core";
import { sizeOf } from "@/lib/card-size";
import { isSell, type Call, type CardDraft, type FoundHabit, type Network } from "@/lib/types";

export interface ArmRequest {
  path: "/habits/arm" | "/cards" | `/suggestions/${string}/accept`;
  body: unknown;
  draft: CardDraft;
  /** The habit is the signed-in account's own (armed through /habits/arm); otherwise a pattern learned from another account. */
  own: boolean;
  learnedFrom: string;
  network: Network;
  /** A card the signed-in user typed in themselves: no habit, no account it was learned from. */
  custom?: boolean;
  /** A rule Alter found in past prices and the owner is accepting. */
  suggested?: boolean;
}

export interface ArmResult {
  cardId: string;
  calls: Call[];
  armed: boolean;
}

/** Your own habit arms through /habits/arm (the api re-checks its evidence); a pattern from another account through POST /cards. */
export function armRequest(input: {
  found: Pick<FoundHabit, "habit" | "evidenceHash" | "sentence">;
  draft: CardDraft;
  original: CardDraft;
  own: boolean;
  learnedFrom: string;
  network: Network;
}): ArmRequest {
  const { found, draft, original, own, learnedFrom, network } = input;
  if (own) {
    const edit: Record<string, number> = {};
    if (draft.conditions.priceChangePct !== original.conditions.priceChangePct) edit.priceChangePct = draft.conditions.priceChangePct;
    if (draft.conditions.minMinutesSinceLastTrade !== original.conditions.minMinutesSinceLastTrade) {
      edit.minMinutesSinceLastTrade = draft.conditions.minMinutesSinceLastTrade;
    }
    if (sizeOf(draft.action) !== sizeOf(original.action)) edit[isSell(draft.action) ? "sellPct" : "sizeAmount"] = sizeOf(draft.action);
    return {
      path: "/habits/arm",
      body: {
        token: found.habit.token,
        // A token can have a buy and a sell habit; the api's default is the buy one.
        ...(found.habit.side === "sell" ? { side: "sell" } : {}),
        evidenceHash: found.evidenceHash,
        ...(Object.keys(edit).length ? { edit } : {}),
      },
      draft,
      own,
      learnedFrom,
      network,
    };
  }
  return {
    path: "/cards",
    body: {
      sourceText: `Learned from the SaucerSwap history of ${learnedFrom} on ${network}: ${found.sentence}`,
      conditions: draft.conditions,
      action: draft.action,
      confirmed: true,
    },
    draft,
    own,
    learnedFrom,
    network,
  };
}

/** A card the user made themselves arms through POST /cards, its source text saying so. */
export function customArmRequest(draft: CardDraft, sentence: string, network: Network): ArmRequest {
  return {
    path: "/cards",
    body: { sourceText: `Made by you: ${sentence}`, conditions: draft.conditions, action: draft.action, confirmed: true },
    draft,
    own: false,
    learnedFrom: "",
    network,
    custom: true,
  };
}

/** Accepting a suggestion arms it through POST /suggestions/:id/accept: the api holds the rule, so the body is empty. */
export function suggestionArmRequest(s: { id: string; conditions: CardDraft["conditions"]; action: CardDraft["action"]; sentence: string }, network: Network = "testnet"): ArmRequest {
  return {
    path: `/suggestions/${s.id}/accept`,
    body: {},
    draft: { sourceText: `Suggested by Alter: ${s.sentence}`, conditions: s.conditions, action: s.action },
    own: false,
    learnedFrom: "",
    network,
    suggested: true,
  };
}

export function armCopy(req: ArmRequest, tokenSymbol: string): { title: string; sentence: string; source: string | null } {
  return {
    title: req.suggested ? "Accept this suggestion" : req.custom ? "Arm your card" : req.own ? "Arm card" : "Arm this pattern for your vault",
    sentence: renderCard(req.draft, tokenSymbol),
    source: req.suggested
      ? "Alter found this rule in past prices. It is not a forecast, and it trades only inside your limits."
      : req.own || req.custom
        ? null
        : `Learned from ${req.learnedFrom}. It trades from your vault, not theirs.`,
  };
}

/** deposit() with HBAR attached. The vault only emits an event, so a small gas limit is enough. */
export function depositCall(contractId: string, hbar: string): Call {
  return { contractId, fn: "deposit", args: [], gas: 80_000, payableHbar: hbar, label: `Deposit ${hbar} HBAR in your vault` };
}

const AMOUNT = /^\d+(\.\d{1,8})?$/;

export function parseAmount(text: string): { ok: true; value: string } | { ok: false; error: string } {
  const t = text.trim();
  if (!AMOUNT.test(t)) return { ok: false, error: "Type an amount of HBAR, like 5 or 2.5." };
  const n = Number(t);
  if (n <= 0) return { ok: false, error: "The amount must be above 0." };
  if (n > 1_000_000) return { ok: false, error: "The amount can be at most 1,000,000 HBAR." };
  return { ok: true, value: String(n) };
}

export function parseLimits(perTrade: string, daily: string): { ok: true; value: { perTradeLimit: number; dailyCap: number } } | { ok: false; error: string } {
  const p = Number(perTrade.trim());
  const d = Number(daily.trim());
  if (perTrade.trim() === "" || !Number.isFinite(p) || p <= 0) return { ok: false, error: "The per-trade limit must be an amount of HBAR above 0." };
  if (p > 100_000) return { ok: false, error: "The per-trade limit can be at most 100,000 HBAR." };
  if (daily.trim() === "" || !Number.isFinite(d) || d <= 0) return { ok: false, error: "The daily cap must be an amount of HBAR above 0." };
  if (d > 1_000_000) return { ok: false, error: "The daily cap can be at most 1,000,000 HBAR." };
  if (d < p) return { ok: false, error: "The daily cap must be at least the per-trade limit." };
  return { ok: true, value: { perTradeLimit: p, dailyCap: d } };
}
