"use client";

import type { CoachFinding } from "@alter/core";
import { useState } from "react";
import { CharterBlock } from "@/app/(app)/chat/blocks/charter-block";
import { TokenMark } from "@/components/dashboard/rows";
import { api } from "@/lib/client";

export type CoachDone = "applied" | "dismissed";
type Sign = { hint: string; toEth?: number; tokenId?: string };

/**
 * What the coach found the owner doing wrong, each with the one fix (docs/coach/contract.md §7).
 * Apply changes a card here; a fix that needs the wallet (raise the daily cap, allow a stock) opens the Charter editor with it filled in,
 * shown under the row. Used by the Suggestions tile and the chat's coach block, so both read the same.
 */
export function CoachList({
  findings,
  done = {},
  onDone,
}: {
  findings: CoachFinding[];
  /** Rows the owner already answered, by key. */
  done?: Record<string, CoachDone>;
  onDone: (key: string, what: CoachDone, cardChanged: boolean) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  /** Fixes that are signed in the wallet: the hint, with the Charter editor open under the row. */
  const [signing, setSigning] = useState<Record<string, Sign>>({});

  async function act(f: CoachFinding, what: "apply" | "dismiss") {
    setBusy(f.key);
    setNotes(({ [f.key]: _gone, ...rest }) => rest);
    try {
      const res = await api<{ sign?: Sign } | undefined>(`/coach/${encodeURIComponent(f.key)}/${what}`, "POST");
      if (what === "apply" && res?.sign) setSigning((s) => ({ ...s, [f.key]: res.sign! }));
      else onDone(f.key, what === "apply" ? "applied" : "dismissed", what === "apply");
    } catch (err) {
      setNotes((n) => ({ ...n, [f.key]: (err as Error).message }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="flex flex-col gap-5" data-testid="coach-list">
      {findings.map((f) => {
        const answered = done[f.key];
        return (
          <li key={f.key} data-testid="coach-finding">
            <div className="flex items-start gap-3">
              <TokenMark symbol={f.tokenSymbol ?? "Alter"} agent />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-5 text-ink">{f.mistake}</p>
                {f.fixText ? <p className="mt-1 text-[13px] leading-[18px] text-sub">{f.fixText}</p> : null}
                <p className="mt-1 text-[13px] leading-[18px] text-sub">
                  Refused {f.refusals} {f.refusals === 1 ? "time" : "times"} {f.check === "daily_cap" ? "today" : "in the last 7 days"}.
                </p>
                {notes[f.key] ? <p className="mt-1 text-[13px] leading-[18px] text-ink">{notes[f.key]}</p> : null}
              </div>
            </div>
            {signing[f.key] && !answered ? (
              <div className="mt-3" data-testid="coach-sign">
                <p className="mb-3 text-[13px] leading-[18px] text-ink">{signing[f.key]!.hint}</p>
                <CharterBlock
                  id={`coach-${f.key}`}
                  propose={{ dailyCapEth: signing[f.key]!.toEth, allowTokenId: signing[f.key]!.tokenId }}
                  // Signed and saved: the row settles now; the worker clears the finding on its next look.
                  onSaved={() => onDone(f.key, "applied", false)}
                />
              </div>
            ) : answered ? (
              <p className="mt-3 text-[13px] leading-[18px] text-sub">{answered === "applied" ? "Applied." : "Dismissed. Alter tells you again if it happens again."}</p>
            ) : (
              <div className="mt-3 flex gap-2">
                {f.fix.kind !== "none" ? (
                  <button type="button" className="pill pill-primary flex-1" disabled={busy === f.key} onClick={() => void act(f, "apply")}>
                    Apply
                  </button>
                ) : null}
                <button type="button" className="pill pill-secondary flex-none px-5" disabled={busy === f.key} onClick={() => void act(f, "dismiss")} aria-label={`Dismiss: ${f.mistake}`}>
                  Dismiss
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
