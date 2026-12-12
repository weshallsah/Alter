"use client";

import { AnimatePresence, motion } from "motion/react";
import type { CoachFinding } from "@alter/core";
import { useCallback, useEffect, useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import { CoachList, type CoachDone } from "@/components/coach/coach-list";
import { suggestionArmRequest } from "@/components/arm/model";
import { Loading } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { exitFast, spring } from "@/lib/motion";
import { emptyLine, evidenceLine, shownSuggestions } from "@/lib/suggestions";
import type { Suggestion, SuggestionsResponse } from "@/lib/types";
import { RowSkeleton, TokenMark } from "./rows";
import { Chip, Tile, TileHead } from "./tile";

/**
 * Rules Alter found on its own in past prices. Accept opens the normal Arm tray (the same checks and wallet
 * signature as any card); Dismiss hides the rule for a month. Nothing here trades until it is accepted.
 */
export function SuggestionsTile({
  index = 0,
  data,
  error,
  refresh,
  onAccepted,
  className,
}: {
  index?: number;
  /** Null while loading. */
  data: SuggestionsResponse | null;
  error?: string | null;
  refresh: () => void;
  /** A suggestion became an armed card. */
  onAccepted?: (cardId: string) => void;
  className?: string;
}) {
  // Rows the owner acted on here: an accepted one leaves the server's list while its tray may still be open.
  const [kept, setKept] = useState<Record<string, Suggestion>>({});
  const [pendings, setPendings] = useState<Record<string, PendingArm>>({});
  const [armed, setArmed] = useState<ReadonlySet<string>>(new Set());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // What the coach found the owner doing wrong: shown first, under "Fix this".
  const [coach, setCoach] = useState<CoachFinding[]>([]);
  const [coachDone, setCoachDone] = useState<Record<string, CoachDone>>({});
  const loadCoach = useCallback(() => {
    // The coach is extra: a failed or odd answer leaves the tile as it was, never breaks it.
    Promise.resolve()
      .then(() => api<{ findings?: CoachFinding[] } | undefined>("/coach"))
      .then((r) => setCoach(Array.isArray(r?.findings) ? r.findings : []))
      .catch(() => setCoach([]));
  }, []);
  useEffect(() => {
    loadCoach();
    const t = setInterval(loadCoach, 60_000);
    return () => clearInterval(t);
  }, [loadCoach]);

  const shown = data ? shownSuggestions(data.suggestions, kept, hidden) : null;

  async function dismiss(s: Suggestion) {
    setBusy(s.id);
    setFailed(null);
    setHidden((h) => new Set(h).add(s.id));
    try {
      await api(`/suggestions/${s.id}/dismiss`, "POST");
      refresh();
    } catch (err) {
      setHidden((h) => {
        const next = new Set(h);
        next.delete(s.id);
        return next;
      });
      setFailed((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Tile index={index} label="Suggested by Alter" className={className} data-testid="suggestions">
      <TileHead title="Suggested by Alter">{shown?.length ? <Chip label={`${shown.length} suggested`}>{shown.length}</Chip> : null}</TileHead>
      {coach.length ? (
        <section className="mt-4" data-testid="coach">
          <h3 className="mb-3 text-[13px] font-medium uppercase tracking-[0.04em] text-sub">Fix this</h3>
          <CoachList
            findings={coach}
            done={coachDone}
            onDone={(key, what, cardChanged) => {
              setCoachDone((d) => ({ ...d, [key]: what }));
              if (cardChanged) onAccepted?.(key.split(":")[0]!);
            }}
          />
        </section>
      ) : null}
      {shown === null ? (
        error ? (
          <p className="mt-4 text-[15px] text-sub">{error}</p>
        ) : (
          <Loading label="Loading suggestions" className="mt-4 flex flex-col gap-4">
            <RowSkeleton />
          </Loading>
        )
      ) : shown.length === 0 ? (
        coach.length ? null : <p className="mt-4 text-[15px] leading-[1.4] text-sub" data-testid="suggestions-empty">
          {emptyLine(data!.lastRunAt)}
        </p>
      ) : (
        <>
          <ul className="mt-4 flex flex-col gap-5">
            <AnimatePresence initial={false}>
              {shown.map((s) => {
                const isArmed = armed.has(s.id);
                const pending = pendings[s.id] ?? s.waiting ?? null;
                return (
                  <motion.li
                    key={s.id}
                    layout="position"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: spring }}
                    exit={{ opacity: 0, transition: exitFast }}
                    data-testid="suggestion"
                  >
                    <div className="flex items-start gap-3">
                      <TokenMark symbol={s.tokenSymbol} tokenId={s.tokenId} agent />
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] leading-5 text-ink">{s.sentence}</p>
                        <p className="mt-1 text-[13px] leading-[18px] text-sub">{evidenceLine(s.evidence, s.side)}</p>
                        {pending && !isArmed ? <p className="mt-1 text-[13px] leading-[18px] text-ink">Accepted. It still needs your signature to allow {s.tokenSymbol} in your vault.</p> : null}
                      </div>
                    </div>
                    <div className="mt-3 flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <ArmTray
                          request={suggestionArmRequest(s)}
                          tokenSymbol={s.tokenSymbol}
                          label={pending ? "Sign to finish" : "Accept"}
                          armed={isArmed}
                          disabledReason={null}
                          pending={pending}
                          onPending={(p) => {
                            if (p) setKept((all) => ({ ...all, [s.id]: s }));
                            setPendings((all) => {
                              const next = { ...all };
                              if (p) next[s.id] = p;
                              else delete next[s.id];
                              return next;
                            });
                          }}
                          onArmed={(cardId) => {
                            setKept((all) => ({ ...all, [s.id]: { ...s, waiting: null } }));
                            setArmed((a) => new Set(a).add(s.id));
                            refresh();
                            onAccepted?.(cardId);
                          }}
                        />
                      </div>
                      {isArmed || pending ? null : (
                        <button
                          type="button"
                          className="pill pill-secondary flex-none px-5"
                          onClick={() => void dismiss(s)}
                          disabled={busy === s.id}
                          aria-label={`Dismiss suggestion: ${s.sentence}`}
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
          <p className="mt-4 text-[13px] leading-[18px] text-sub">Found in past prices, not a forecast. An accepted card trades only inside your limits.</p>
        </>
      )}
      <p aria-live="polite" className="min-h-[18px] pt-2 text-[13px] leading-[18px] text-refuse">
        {failed ?? ""}
      </p>
    </Tile>
  );
}
