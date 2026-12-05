import { REFUSAL } from "./plain";
import type { ApprovalRow, DecisionRow, Proposal } from "./types";

export type NoticeKind = "approval" | "suggestion" | "refusal";

/** Something the owner should know about: a new ask, a new suggestion, a refusal. */
export interface Notice {
  /** Stable across polls: kind plus the row's ID. */
  key: string;
  kind: NoticeKind;
  title: string;
  body: string;
  at: string;
  /** Where on the page it is shown. */
  href: string;
}

export interface NoticeSources {
  approvals: ApprovalRow[] | null;
  proposals: Proposal[] | null;
  decisions: DecisionRow[] | null;
}

const symbol = (i: { tokenOutSymbol: string | null; tokenOut: string }) => i.tokenOutSymbol ?? i.tokenOut;

/** Every current notice, newest first. Sources not loaded yet contribute nothing. */
export function noticesFrom({ approvals, proposals, decisions }: NoticeSources): Notice[] {
  const out: Notice[] = [];
  for (const a of approvals ?? []) {
    if (a.status !== "pending") continue;
    out.push({
      key: `approval:${a.id}`,
      kind: "approval",
      title: "Needs your approval",
      body: `Your agent wants to buy ${symbol(a.intent)} with ${a.intent.amountIn} HBAR, more than your per-trade limit.`,
      at: a.createdAt,
      href: "#approvals",
    });
  }
  for (const p of proposals ?? []) {
    out.push({ key: `suggestion:${p.id}`, kind: "suggestion", title: "New suggestion", body: `Change a habit's spend per buy from ${p.change.from} to ${p.change.to} HBAR.`, at: p.createdAt, href: "#suggestions" });
  }
  for (const d of decisions ?? []) {
    if (d.event !== "evaluated" || d.verdict !== "refuse") continue;
    out.push({
      key: `refusal:${d.id}`,
      kind: "refusal",
      title: "Not bought",
      body: `${d.intent.amountIn} HBAR of ${symbol(d.intent)}: ${REFUSAL[d.failedCheck ?? "unknown"] ?? REFUSAL.unknown}. Nothing was sent.`,
      at: d.createdAt,
      href: "#activity",
    });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/**
 * Notices that appeared since the previous poll. `previous` is null on the first poll after
 * the page loads: nothing is "new" then, so old rows never pop up as toasts.
 */
export function arrived(previous: ReadonlySet<string> | null, current: Notice[]): Notice[] {
  if (previous === null) return [];
  return current.filter((n) => !previous.has(n.key));
}

/** Notices the owner has not looked at: newer than the last time they opened the list. */
export function unseen(current: Notice[], seenAt: number): Notice[] {
  return current.filter((n) => Date.parse(n.at) > seenAt);
}
