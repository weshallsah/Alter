"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorNote, ExtLink, OkNote, SectionTitle, StatTile, When } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api, fmt, timeAgo, useAction, usePoll } from "@/lib/client";
import { useConfig } from "@/lib/config";
import {
  durationParts,
  durationWords,
  editFormOf,
  habitsHeading,
  habitsPath,
  isAccountId,
  parseEdit,
  periodWords,
  replayBar,
  replaySummary,
  replayTimeline,
  tradeSpan,
  type EditForm,
  type TimelineRow,
} from "@/lib/habits";
import type { CardEvidence, CardMetrics, CardRow, CardStatus, EvidenceTrade, FoundHabit, HabitsResponse, Network } from "@/lib/types";

type Target = { account: string; network: Network };

const STATUS_LABEL: Record<CardStatus, string> = { armed: "On", paused: "Off", rejected: "Dismissed", draft: "Not on yet" };

const SUMMARY = "text-sm underline decoration-dotted underline-offset-4 hover:decoration-solid";

function SeededBadge() {
  return (
    <Badge variant="outline" className="border-ask/60 text-ask">
      Seeded demo data
    </Badge>
  );
}

/** A card learned from seeded demo trades: its evidence is shown only in demo mode. */
function SeededHiddenNote() {
  return (
    <p className="text-muted-foreground text-xs">
      This habit was learned from practice trades made by a script (demo data). Those trades are shown only in demo mode (ALTER_DEMO=1).
    </p>
  );
}

function EvidenceList({ evidence, symbol }: { evidence: EvidenceTrade[]; symbol: string }) {
  return (
    <details className="text-sm">
      <summary className={SUMMARY}>
        The {evidence.length} past buy{evidence.length === 1 ? "" : "s"} this habit is based on
      </summary>
      <ul className="mt-2 space-y-1.5">
        {evidence.map((t) => (
          <li key={t.txId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
            <span className="tabular-nums">
              <time dateTime={t.ts}>{new Date(t.ts).toLocaleString()}</time> · {fmt(t.amountIn)} HBAR in, {fmt(t.amountOut)} {symbol} out
            </span>
            <span className="flex items-baseline gap-2">
              {t.seeded && <span className="text-ask">seeded</span>}
              <ExtLink href={t.url}>HashScan</ExtLink>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const EDIT_FIELDS: { key: keyof EditForm; label: string }[] = [
  { key: "priceChangePct", label: "Price drop that triggers it (%, negative)" },
  { key: "windowMin", label: "Within (minutes)" },
  { key: "minMinutesSinceLastTrade", label: "Wait between buys (minutes)" },
  { key: "maxExposurePct", label: "Stop when this % of the wallet is in it" },
  { key: "sizeAmount", label: "Spend per buy (HBAR)" },
];

const clock = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

const ROW_STATE: Record<TimelineRow["kind"], { label: string; className: string }> = {
  both: { label: "Both", className: "border-allow/60 text-allow" },
  "card only": { label: "Habit only", className: "border-ask/60 text-ask" },
  "you only": { label: "You only", className: "text-foreground" },
};

/** The replay next to the owner's real buys: one row per moment, the card on the left, the owner on the right. */
function SideBySide({ found, symbol }: { found: FoundHabit; symbol: string }) {
  if (!found.replay) return null;
  // An API that does not send `buys` still sends the trades behind the habit; the table then lists only those.
  const allBuys = found.buys !== undefined;
  const rows = replayTimeline(found.replay.fires, found.buys ?? found.evidence);
  if (rows.length === 0) return null;
  return (
    <details open={rows.length <= 30}>
      <summary className={SUMMARY}>Side by side: the habit and your real buys ({rows.length} rows)</summary>
      <div
        className="focus-visible:ring-foreground/60 mt-2 max-h-[30rem] overflow-auto rounded-md border outline-none focus-visible:ring-2"
        role="region"
        aria-label="Side by side table, scrollable"
        tabIndex={0}
      >
        <table className="w-full table-fixed text-left text-xs">
          <caption className="sr-only">When the habit would have bought, next to what you actually did</caption>
          <thead className="bg-secondary sticky top-0">
            <tr>
              <th scope="col" className="w-[38%] px-2 py-1.5 font-medium">
                The habit would have
              </th>
              <th scope="col" className="px-2 py-1.5 font-medium">
                You actually
              </th>
              <th scope="col" className="w-[5.5rem] px-2 py-1.5 text-right font-medium">
                Who
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.at}-${r.buy?.txId ?? "fire"}`} className="border-t align-top">
                <td className="px-2 py-1.5">
                  {r.fireAt ? (
                    <span>
                      bought {fmt(found.draft.action.sizeAmount)} HBAR of {symbol}
                      <span className="text-muted-foreground block tabular-nums">{clock(r.fireAt)}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">done nothing</span>
                  )}
                </td>
                <td className="px-2 py-1.5">
                  {r.buy ? (
                    <span>
                      bought {fmt(r.buy.amountIn)} HBAR of {symbol}
                      {r.buy.evidence === false && <span className="text-muted-foreground"> (no drop before it)</span>}
                      <span className="text-muted-foreground block tabular-nums">
                        {clock(r.buy.ts)} · <ExtLink href={r.buy.url}>HashScan</ExtLink>
                      </span>
                    </span>
                  ) : r.kind === "both" ? (
                    <span className="text-muted-foreground">bought (this buy is not listed)</span>
                  ) : (
                    <span className="text-muted-foreground">did not trade</span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Badge variant="outline" className={ROW_STATE[r.kind].className}>
                    {ROW_STATE[r.kind].label}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!allBuys && (
        <p className="text-muted-foreground mt-1 text-xs">Only the buys behind the habit are listed here, so missed buys may not appear.</p>
      )}
    </details>
  );
}

/** The replay as three counts and one bar of the owner's real buys: matched or missed. */
function Replay({ found, symbol }: { found: FoundHabit; symbol: string }) {
  const r = found.replay;
  if (!r) {
    return (
      <div className="space-y-1">
        <SectionTitle>What this habit would have done</SectionTitle>
        <p className="text-muted-foreground text-xs">No replay: there were not enough price points for this token in the period.</p>
      </div>
    );
  }
  const bar = replayBar(r);
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <SectionTitle>What this habit would have done</SectionTitle>
        <p className="text-muted-foreground text-xs">
          Replayed over the same period, the habit would have bought {r.fired} time{r.fired === 1 ? "" : "s"}. A match is when you really bought within{" "}
          {fmt(r.toleranceMin, 1)} minutes of it.
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <StatTile label="Matched" value={r.coincided} note="habit and you" />
        <StatTile label="Extra" value={r.extra} note="habit only" />
        <StatTile label="Missed" value={r.missed} note="you only" />
      </dl>
      {bar.total > 0 && (
        <div className="space-y-1.5">
          <div role="img" aria-label={replaySummary(r)} className="bg-background flex h-3 overflow-hidden rounded-full border">
            <div className="bg-allow h-full" style={{ width: `${bar.matchedPct}%` }} />
            <div
              className="h-full"
              style={{
                width: `${bar.missedPct}%`,
                backgroundImage: "repeating-linear-gradient(135deg, var(--ask) 0 3px, transparent 3px 6px)",
              }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 text-xs">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="bg-allow inline-block size-2.5 rounded-sm" />
              Matched {r.coincided}
            </span>
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block size-2.5 rounded-sm border"
                style={{ backgroundImage: "repeating-linear-gradient(135deg, var(--ask) 0 2px, transparent 2px 4px)" }}
              />
              Missed {r.missed}
            </span>
          </div>
          <p className="text-sm">{bar.label}</p>
        </div>
      )}
      {bar.total === 0 && <p className="text-sm">{bar.label}</p>}
      <SideBySide found={found} symbol={symbol} />
      <p className="text-muted-foreground text-xs">
        The habit was found in this same history, so a high match shows it copies what you did, not that it predicts anything.
      </p>
    </div>
  );
}

/** What a card has done since it was armed, counted from the decisions table. Counts only: never a price, profit or loss. */
function OperationalMetrics({ metrics: m }: { metrics: CardMetrics }) {
  return (
    <div className="space-y-2">
      <SectionTitle>Operational metrics</SectionTitle>
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-3">
        <StatTile label="Fires" value={m.fires} note="conditions met" />
        <StatTile label="Allowed" value={m.allowed} note="agent swapped" />
        <StatTile label="Asked" value={m.asked} note="sent to you" />
        <StatTile label="Approved" value={m.approved} note="you signed" />
        <StatTile label="Rejected" value={m.rejected} note="you declined" />
        <StatTile label="Refused" value={m.refused} note="no transaction" />
      </dl>
      <p className="text-muted-foreground text-xs">
        Last fired: {m.lastFiredAt ? <When iso={m.lastFiredAt} /> : "never"}. These count what the agent did, not whether a trade did well.
      </p>
    </div>
  );
}

/** The evidence a history-learned card was armed on: its supporting trades, their window and the backtest counts. */
function CardEvidenceBlock({ evidence: e, source }: { evidence: CardEvidence; source: CardRow["evidenceSource"] }) {
  return (
    <div className="space-y-2">
      <SectionTitle>What this habit was based on when you turned it on</SectionTitle>
      <dl className="grid grid-cols-2 gap-2">
        <StatTile label="Supporting trades" value={e.supportingTrades} note="your own buys" />
        <StatTile label="Last observed" value={timeAgo(e.lastObserved)} note={new Date(e.lastObserved).toLocaleString()} />
      </dl>
      <p className="text-muted-foreground text-xs">
        Window: {periodWords(e.from, e.to)} ({durationWords(Math.max(1, (Date.parse(e.to) - Date.parse(e.from)) / 60_000))}).
      </p>
      {e.backtest ? (
        <>
          <dl className="grid grid-cols-3 gap-2">
            <StatTile label="Matched" value={e.backtest.matched} note="habit and you" />
            <StatTile label="Extra" value={e.backtest.extra} note="habit only" />
            <StatTile label="Missed" value={e.backtest.missed} note="you only" />
          </dl>
          <p className="text-muted-foreground text-xs">
            Replayed on your history, it would have bought {e.backtest.fired} time{e.backtest.fired === 1 ? "" : "s"}, next to your {e.backtest.realTrades} real buys.
          </p>
        </>
      ) : (
        <p className="text-muted-foreground text-xs">
          {source === "habit" ? "No replay was saved: this habit was turned on before replays were stored." : "No replay: too few prices in the period."}
        </p>
      )}
    </div>
  );
}

function HabitItem({
  found,
  isOwner,
  liveCard,
  onChanged,
}: {
  found: FoundHabit;
  isOwner: boolean;
  /** The card's row from the 3-second /cards poll, when it has one. Its status is newer than the habits read. */
  liveCard: CardRow | undefined;
  onChanged: () => void;
}) {
  const { habit: h, tokenSymbol: symbol } = found;
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<EditForm>(() => editFormOf(found.draft));
  const fieldId = (key: string) => `habit-${h.token}-${key}`;

  const card = found.card ? { ...found.card, ...(liveCard ? { status: liveCard.status, sentence: liveCard.sentence } : {}) } : null;
  const decided = card !== null && card.status !== "draft";
  // One main action per state: arm a new or changed habit; otherwise re-arm or pause the card already decided on.
  const showArm = editing || !decided || card?.status === "rejected" || (card?.evidenceHash ?? null) !== found.evidenceHash;

  const arm = () =>
    action.run(async () => {
      let edit = {};
      if (editing) {
        const parsed = parseEdit(form, found.draft);
        if (!parsed.ok) throw new Error(parsed.error);
        edit = parsed.edit;
      }
      const res = await api<{ card: { sentence: string } }>("/habits/arm", "POST", { token: h.token, evidenceHash: found.evidenceHash, edit });
      setEditing(false);
      onChanged();
      return `Turned on. The agent now follows this habit: ${res.card.sentence}`;
    });

  const reject = () =>
    action.run(async () => {
      await api("/habits/reject", "POST", { token: h.token });
      setEditing(false);
      onChanged();
      return "Dismissed. The agent will not follow this habit.";
    });

  const setStatus = (status: "armed" | "paused") =>
    action.run(async () => {
      if (!card) return;
      await api(`/cards/${card.id}/status`, "PATCH", { status });
      onChanged();
    });

  const gap = durationParts(h.medianGapMin);

  return (
    <li id={card ? `card-${card.id}` : undefined} className="space-y-4 rounded-lg border p-3 sm:p-4">
      <div className="space-y-2">
        {found.seeded && <SeededBadge />}
        <p className="text-base leading-snug font-semibold sm:text-lg">{found.sentence}</p>
        <p className="text-muted-foreground text-xs">
          Token: {symbol}
          {symbol !== h.token && ` (${h.token})`}
          {found.wordedBy === "llm" && " · Sentence built by code; an LLM only picked which of three wordings to show."}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
        <StatTile label="Usual dip" value={`${fmt(h.medianDipPct, 2)}%`} note={`median, within ${h.windowMin} min`} />
        <StatTile label="Usual size" value={fmt(h.medianSize)} unit="HBAR" note="median per buy" />
        <StatTile label="Usual gap" value={gap.value} unit={gap.unit} note="median between buys" />
        <StatTile label="Buys that fit" value={h.count} unit={h.count === 1 ? "buy" : "buys"} note={`over ${durationWords(h.periodDays * 1440)}`} />
      </dl>
      {h.takeProfitPct !== undefined && (
        <p className="text-muted-foreground text-xs">
          Median sell above buy: <span className="tabular-nums">{fmt(h.takeProfitPct, 2)}%</span> (shown only, not automated)
        </p>
      )}

      <EvidenceList evidence={found.evidence} symbol={symbol} />

      <Replay found={found} symbol={symbol} />

      <div className="bg-secondary/50 space-y-3 rounded-md border p-3">
        <div className="space-y-1">
          <SectionTitle>Suggested habit</SectionTitle>
          <p className="text-sm font-medium">{found.draftSentence}</p>
        </div>

        {decided && card && (
          <div className="space-y-1 border-t pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">Status</span>
              <Badge variant={card.status === "armed" ? "default" : "secondary"}>{STATUS_LABEL[card.status]}</Badge>
            </div>
            {card.status !== "rejected" && <p className="text-sm">Set up now: {card.sentence}</p>}
            {card.status === "rejected" && (
              <p className="text-muted-foreground text-xs">You dismissed this habit. You can still turn it on below.</p>
            )}
            {card.evidenceHash && card.evidenceHash !== found.evidenceHash && (
              <p className="text-muted-foreground text-xs">
                Your history has changed since then. The suggestion above is from your history as it is now.
              </p>
            )}
          </div>
        )}

        {isOwner ? (
          <>
            {editing && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                {EDIT_FIELDS.map((f) => (
                  <div key={f.key} className="space-y-1">
                    <Label htmlFor={fieldId(f.key)} className="text-xs">
                      {f.label}
                    </Label>
                    <Input
                      id={fieldId(f.key)}
                      inputMode="decimal"
                      value={form[f.key]}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    />
                  </div>
                ))}
                <p className="text-muted-foreground col-span-full text-xs">
                  Your rules still apply: spending more than your per-trade amount makes the agent ask you each time.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {showArm && (
                <Button disabled={action.busy} onClick={arm}>
                  {action.busy ? "Saving…" : editing ? "Turn on with these numbers" : decided ? "Turn on the new version" : "Turn on this habit"}
                </Button>
              )}
              {card?.status === "paused" && !editing && (
                <Button variant={showArm ? "outline" : "default"} disabled={action.busy} onClick={() => setStatus("armed")}>
                  Turn on again
                </Button>
              )}
              <Button
                variant="outline"
                disabled={action.busy}
                aria-expanded={editing}
                onClick={() => {
                  if (!editing) setForm(editFormOf(found.draft));
                  setEditing(!editing);
                }}
              >
                {editing ? "Cancel" : "Change numbers"}
              </Button>
              {card?.status === "armed" && (
                <Button variant="outline" disabled={action.busy} onClick={() => setStatus("paused")}>
                  Turn off
                </Button>
              )}
              {card?.status !== "rejected" && (
                <Button
                  variant="ghost"
                  className="text-refuse hover:bg-refuse/10 hover:text-refuse ml-auto px-2 underline decoration-dotted underline-offset-4"
                  disabled={action.busy}
                  onClick={reject}
                >
                  Dismiss
                </Button>
              )}
            </div>
            {showArm && decided && card?.status !== "rejected" && (
              <p className="text-muted-foreground text-xs">
                Turning on the new version replaces the one set up now (that one is turned off), so one habit runs per token.
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground text-xs">View only: habits can be turned on only for your own account, on this app&apos;s network.</p>
        )}
        <ErrorNote>{action.error}</ErrorNote>
        <OkNote>{action.note}</OkNote>
      </div>

      {liveCard && liveCard.status !== "rejected" && (
        <div className="space-y-4 rounded-md border p-3">
          {liveCard.evidence && <CardEvidenceBlock evidence={liveCard.evidence} source={liveCard.evidenceSource} />}
          {liveCard.evidenceSource === "seeded-hidden" && <SeededHiddenNote />}
          <OperationalMetrics metrics={liveCard.metrics} />
        </div>
      )}
    </li>
  );
}

function TryAccount({ viewing, busy, onLook, onBack }: { viewing: Target | null; busy: boolean; onLook: (t: Target) => void; onBack: () => void }) {
  const [account, setAccount] = useState("");
  const configNetwork = useConfig().data?.network;
  const [network, setNetwork] = useState<Network | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Until the owner picks one, the network is the one this app is configured for.
  const shownNetwork: Network = network ?? (configNetwork === "mainnet" ? "mainnet" : "testnet");

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!isAccountId(account)) {
          setError("Enter a Hedera account ID like 0.0.1234.");
          return;
        }
        setError(null);
        onLook({ account: account.trim(), network: shownNetwork });
      }}
    >
      <SectionTitle>Look at another account</SectionTitle>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="tryAccount" className="block">Account ID</Label>
          <Input
            id="tryAccount"
            placeholder="0.0.x"
            value={account}
            aria-invalid={error !== null}
            onChange={(e) => setAccount(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tryNetwork" className="block">Network</Label>
          <select
            id="tryNetwork"
            className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
            value={shownNetwork}
            onChange={(e) => setNetwork(e.target.value as Network)}
          >
            <option value="testnet">testnet</option>
            <option value="mainnet">mainnet</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" disabled={busy}>
          Read its trades
        </Button>
        {viewing && (
          <Button variant="outline" disabled={busy} onClick={onBack}>
            Back to my account
          </Button>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <p className="text-muted-foreground text-xs">Read only. Nothing is signed or sent, on either network.</p>
    </form>
  );
}

/** Cards without a habit item on screen can still be paused or re-armed here. */
function OtherCards({ cards, onChanged }: { cards: CardRow[]; onChanged: () => void }) {
  const action = useAction();
  if (cards.length === 0) return null;
  const setStatus = (card: CardRow, status: "armed" | "paused") =>
    action.run(async () => {
      await api(`/cards/${card.id}/status`, "PATCH", { status });
      onChanged();
    });
  return (
    <details>
      <summary className={SUMMARY}>Other habits ({cards.length})</summary>
      <p className="text-muted-foreground mt-2 text-xs">Habits not shown above, such as ones you taught in words. Turn them on or off here.</p>
      <ErrorNote>{action.error}</ErrorNote>
      <ul className="mt-2 space-y-2">
        {cards.map((card) => {
          const armed = card.status === "armed";
          return (
            <li key={card.id} id={`card-${card.id}`} className="rounded-md border px-3 py-2">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs">{card.sentence}</p>
                <Badge variant={armed ? "default" : "secondary"}>{STATUS_LABEL[card.status]}</Badge>
              </div>
              <p className="text-muted-foreground mt-1 text-xs">{card.habit ? "Learned from your history" : `Taught in words: “${card.sourceText}”`}</p>
              <Button size="sm" variant="outline" className="mt-2" disabled={action.busy} onClick={() => setStatus(card, armed ? "paused" : "armed")}>
                {armed ? "Turn off" : "Turn on again"}
              </Button>
              <div className="mt-3 space-y-3">
                {card.evidence && <CardEvidenceBlock evidence={card.evidence} source={card.evidenceSource} />}
                {card.evidenceSource === "seeded-hidden" && <SeededHiddenNote />}
                <OperationalMetrics metrics={card.metrics} />
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** Seconds since the read began. Decorative: the status line next to it carries the message. */
function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span aria-hidden className="tabular-nums">
      {seconds}s
    </span>
  );
}

function LoadingSkeleton() {
  return (
    <div aria-hidden className="space-y-3 rounded-lg border p-4 motion-safe:animate-pulse">
      <div className="bg-secondary h-5 w-11/12 rounded" />
      <div className="bg-secondary h-5 w-3/4 rounded" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-secondary h-16 rounded-md" />
        ))}
      </div>
      <div className="bg-secondary h-3 rounded-full" />
      <div className="bg-secondary h-24 rounded-md" />
    </div>
  );
}

export function HabitsPanel() {
  const [target, setTarget] = useState<Target | null>(null);
  const [data, setData] = useState<HabitsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [readAt, setReadAt] = useState<string | null>(null);
  const latest = useRef(0);
  const cards = usePoll<{ cards: CardRow[] }>("/cards");

  // A history read is slow (up to about 20 s), so it runs on mount, on Refresh and after a decision: never on the poll.
  // `quiet` keeps the current result on screen while the new one loads.
  const load = useCallback(async (t: Target | null, quiet = false, fresh = false) => {
    const call = ++latest.current;
    if (!quiet) {
      setLoading(true);
      setData(null);
    }
    setError(null);
    try {
      const path = habitsPath(t);
      const next = await api<HabitsResponse>(fresh ? `${path}${path.includes("?") ? "&" : "?"}refresh=1` : path);
      if (call !== latest.current) return;
      setData(next);
      setReadAt(new Date().toISOString());
    } catch (err) {
      if (call === latest.current) setError(err instanceof Error ? err.message : "Could not read the history.");
    } finally {
      if (call === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(target);
    return () => {
      latest.current++;
    };
  }, [load, target]);

  const onChanged = () => {
    cards.refresh();
    void load(target, true);
  };

  const cardList = cards.data?.cards ?? [];
  // Cards with no habit item above them still need a pause control: older cards, and an armed habit card while
  // another account is on screen. Paused cards that a newer habit card replaced are left out.
  const shownIds = new Set((data?.isOwner ? data.habits : []).map((f) => f.card?.id).filter(Boolean));
  const otherCards = cardList.filter((c) => !shownIds.has(c.id) && (c.habit == null || c.status === "armed"));
  const span = data ? tradeSpan(data.habits.flatMap((f) => (f.buys?.length ? f.buys : f.evidence))) : null;
  const anySeeded = !!data && (data.seededTradeCount > 0 || data.habits.some((f) => f.seeded || f.evidence.some((t) => t.seeded)));

  return (
    <Card id="habits">
      <CardHeader>
        <CardTitle className="text-lg">Habits</CardTitle>
        <CardDescription>
          Habits are buying rules the agent can follow, found in your own past trades (by code, not an AI model). The agent follows a habit only after you turn
          it on.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3" aria-busy={loading}>
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-lg font-semibold" aria-live="polite">
              {data ? habitsHeading(data.habits.length, data.tradeCount) : loading ? "Reading history" : "No result"}
            </h3>
            <Button size="sm" variant="outline" disabled={loading} onClick={() => void load(target, false, true)}>
              Refresh
            </Button>
          </div>

          <p role="status" className="text-muted-foreground text-sm empty:hidden">
            {loading ? (
              <>
                Reading your past trades and prices from Hedera. This usually takes 15 to 40 seconds. <Elapsed />
              </>
            ) : null}
          </p>
          {loading && !data && <LoadingSkeleton />}
          <ErrorNote>{error}</ErrorNote>

          {data && (
            <>
              {data.source === "sample" && (
                <p role="note" className="border-ask/50 bg-ask/10 rounded-md border px-3 py-2 text-sm font-medium">
                  Demo mode: sample data, not read from the network
                  {data.label && <span className="text-muted-foreground block text-xs font-normal">{data.label}</span>}
                </p>
              )}
              {anySeeded && (
                <div role="note" className="border-ask/50 bg-ask/10 space-y-1 rounded-md border px-3 py-2">
                  <SeededBadge />
                  <p className="text-xs">
                    Demo mode: these are real {data.network} swaps made by a script to stage a history
                    {data.seededTradeCount > 0 ? ` (${data.seededTradeCount} of ${data.tradeCount} trades).` : "."}
                  </p>
                </div>
              )}
              <p className="text-muted-foreground text-xs">
                <span className="text-foreground">{data.account}</span>
                {data.isOwner ? " (yours)" : " (view only)"} · {data.network} · {data.tradeCount} trade{data.tradeCount === 1 ? "" : "s"} read ·{" "}
                {span ? `buys from ${periodWords(span.from, span.to)}` : `prices checked from ${periodWords(data.period.from, data.period.to)}`}
                {readAt && <> · read <When iso={readAt} /></>}
              </p>
              {data.note && <p className="text-muted-foreground text-xs">{data.note}</p>}
              {data.hiddenSeededCount > 0 && (
                <p className="text-muted-foreground text-xs">
                  {data.hiddenSeededCount} seeded demo trade{data.hiddenSeededCount === 1 ? " is" : "s are"} left out: demo mode is off.
                </p>
              )}
              {data.habits.length === 0 && (
                <p className="rounded-md border px-3 py-3 text-sm">
                  A habit needs at least {data.minTrades} buys of one token that follow a price drop.
                  <span className="text-muted-foreground block text-xs">
                    This history has none, and Alter never makes one up. Look at another account below, or teach a habit in words.
                  </span>
                </p>
              )}
              <ul className="space-y-3 empty:hidden">
                {data.habits.map((found) => (
                  <HabitItem
                    key={`${data.network}:${data.account}:${found.habit.token}:${found.evidenceHash}`}
                    found={found}
                    isOwner={data.isOwner}
                    liveCard={cardList.find((c) => c.id === found.card?.id)}
                    onChanged={onChanged}
                  />
                ))}
              </ul>
            </>
          )}
        </div>

        <hr />
        <TryAccount viewing={target} busy={loading} onLook={setTarget} onBack={() => setTarget(null)} />

        <ErrorNote>{cards.error}</ErrorNote>
        {otherCards.length > 0 && (
          <>
            <hr />
            <OtherCards cards={otherCards} onChanged={cards.refresh} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
