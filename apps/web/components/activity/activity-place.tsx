"use client";

import { ArrowLeft, ArrowUpRight, CaretDown } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { Avatar } from "@/components/avatar";
import { ConnectTray } from "@/components/connect-tray";
import { RowSkeleton, TokenMark, tradeDone, tradeTitle, when } from "@/components/dashboard/rows";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { PlaceState } from "@/components/place";
import { Loading } from "@/components/ui/skeleton";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/money";
import { exitFast, spring } from "@/lib/motion";
import type { DecisionRow, Verdict } from "@/lib/types";
import { useUsdRate } from "@/lib/usd";
import { hbarText } from "@/lib/vault-calls";
import { useWallet } from "@/lib/wallet";
import { everyText, HeartbeatLine } from "./heartbeat-panel";
import { agoText } from "./scale";
import { plainLine, shownExplanation, shownVerdict, type ActivityResponse } from "./types";
import { useLive, useNow } from "./use-live";

const LOG_MS = 3000;
const ACTIVITY_MS = 8000;

type Filter = Verdict | "all";

const FILTERS: { id: Filter; label: string; dot?: string }[] = [
  { id: "all", label: "All" },
  { id: "allow", label: "Allowed", dot: "bg-allow" },
  { id: "ask", label: "Asked", dot: "bg-ask" },
  { id: "refuse", label: "Refused", dot: "bg-refuse" },
];

/** Every decision for your vault, newest first, as the agent wrote it to HCS. Reached from Dashboard's "View all". */
export function ActivityPlace() {
  const wallet = useWallet();
  const signedIn = Boolean(wallet.me);
  const now = useNow();
  const log = useLive<{ decisions: DecisionRow[] }>("/decisions?limit=100", LOG_MS, signedIn);
  const activity = useLive<ActivityResponse>("/activity?range=1h", ACTIVITY_MS, signedIn);

  const a = activity.data;
  const every = a
    ? everyText(
        a.heartbeat.ticks.reduce((k, t) => k + t.count, 0),
        Date.parse(a.to) - Date.parse(a.from),
      )
    : null;

  return (
    <div data-wide className="flex flex-col gap-4">
      <div>
        <Link href="/dashboard" className="more -ml-1 inline-flex h-10 items-center gap-2 rounded-full px-1 text-[15px]">
          <ArrowLeft size={16} weight="bold" aria-hidden="true" /> Dashboard
        </Link>
      </div>
      {wallet.checked && !signedIn ? (
        <PlaceState
          illustration="welcome"
          title="Connect your wallet to see what your agent did."
          hint="Every decision is written to Hedera, and each one links to it."
          action={<ConnectTray />}
        />
      ) : (
        <LogTile data={log.data?.decisions ?? null} error={log.error} lastTickAt={a ? a.heartbeat.lastTickAt : undefined} every={every} now={now} />
      )}
    </div>
  );
}

function LogTile({
  data,
  error,
  lastTickAt,
  every,
  now,
}: {
  data: DecisionRow[] | null;
  error: string | null;
  lastTickAt: string | null | undefined;
  every: string | null;
  now: number;
}) {
  const reduce = useReducedMotion();
  const rate = useUsdRate();
  const [verdict, setVerdict] = useState<Filter>("all");
  const [card, setCard] = useState("all");
  const rows = (data ?? []).filter((d) => (verdict === "all" || shownVerdict(d).verdict === verdict) && (card === "all" || d.card.id === card));
  const cards = [...new Map((data ?? []).map((d) => [d.card.id, d.card.sentence] as const))];

  return (
    <Tile label="Activity">
      <TileHead title="Activity" serif>
        {data ? <Chip>{data.length === 1 ? "1 decision" : `${data.length} decisions`}</Chip> : null}
      </TileHead>
      <div className="mt-2">
        <HeartbeatLine lastTickAt={lastTickAt} every={every} now={now} />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Show decisions" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const on = verdict === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setVerdict(f.id)}
                className={cx(
                  "flex h-10 items-center gap-2 rounded-full px-4 text-[15px] font-medium transition-colors duration-200",
                  on ? "bg-primary text-on-primary" : "bg-bg text-ink hover:bg-tile-hi",
                )}
              >
                {f.dot ? <span aria-hidden="true" className={cx("size-2 rounded-full", f.dot)} /> : null}
                {f.label}
              </button>
            );
          })}
        </div>
        {cards.length > 1 ? (
          <label className="relative min-w-0 basis-[220px] sm:max-w-[360px] sm:flex-1">
            <span className="sr-only">Show decisions of one card</span>
            <select
              value={card}
              onChange={(e) => setCard(e.target.value)}
              className="h-10 w-full cursor-pointer appearance-none truncate rounded-full bg-bg pr-10 pl-4 text-[15px] text-ink outline-none hover:bg-tile-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <option value="all">All cards</option>
              {cards.map(([id, sentence]) => (
                <option key={id} value={id}>
                  {sentence}
                </option>
              ))}
            </select>
            <CaretDown size={14} weight="bold" aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-sub" />
          </label>
        ) : null}
      </div>

      <p className="mt-2 min-h-[18px] text-[13px] leading-[18px] text-refuse" role="status">
        {error && data ? "Couldn't refresh just now. Showing the last entries." : (error ?? "")}
      </p>

      {!data ? (
        error ? null : (
          <Loading label="Loading decisions" className="mt-4 flex flex-col gap-6">
            {[0, 1, 2, 3, 4].map((i) => (
              <RowSkeleton key={i} />
            ))}
          </Loading>
        )
      ) : data.length === 0 ? (
        <p className="mt-4 text-[15px] leading-[1.4] text-sub">No decisions yet. When a card fires, what Alter did shows up here, with its proof on Hedera.</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-[15px] leading-[1.4] text-sub">Nothing matches these filters.</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-6" aria-live="polite" aria-relevant="additions" data-testid="activity-log">
          <AnimatePresence initial={false} mode="popLayout">
            {rows.map((d) => (
              <motion.li
                key={d.id}
                layout={reduce ? false : "position"}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
                animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: exitFast }}
                transition={spring}
              >
                <LogRow d={d} rate={rate} now={now} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Tile>
  );
}

/** A decision in the "Recent trades" style: who acted, what happened and why, the amount, and its proof on HashScan. */
function LogRow({ d, rate, now }: { d: DecisionRow; rate: number | null; now: number }) {
  const advanced = useAdvanced();
  const wallet = useWallet();
  const done = tradeDone(d);
  // Approved and rejected are your answers to an ask; the rest is the agent's own call.
  const yours = d.event === "approved" || d.event === "rejected";
  const why = advanced ? shownExplanation(d) : plainLine(d);
  return (
    <div className="flex items-start gap-3 lg:items-center">
      <TokenMark symbol={d.intent.tokenOutSymbol ?? ""} by={yours ? <Avatar accountId={wallet.me?.accountId} size={16} /> : <Avatar agent size={16} />} />
      <div className="min-w-0 flex-1 lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] lg:items-center lg:gap-8">
        <div className="min-w-0">
          <p className="truncate text-[16px] leading-5 font-medium text-ink">{tradeTitle(d)}</p>
          <p className="text-[13px] leading-[18px] text-sub">
            <time dateTime={d.createdAt} title={new Date(d.createdAt).toLocaleString()}>
              {when(d.createdAt)}
            </time>
            <span className="hidden sm:inline"> · {agoText(now - Date.parse(d.createdAt))}</span>
          </p>
        </div>
        <div className="mt-1 min-w-0 lg:mt-0">
          <p className="line-clamp-2 text-[14px] leading-[1.4] text-sub">{why}</p>
          <Proof d={d} />
          {advanced && d.checks.length ? (
            <ul className="mt-1.5 flex flex-col gap-0.5 font-mono text-[11.5px] leading-4">
              {d.checks.map((c) => (
                <li key={c.name} className="flex gap-2">
                  <span className={c.pass ? "text-sub" : "text-refuse"}>{c.pass ? "pass" : "fail"}</span>
                  <span className="text-ink">{c.name}</span>
                  <span className="truncate text-sub">{c.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <div className="flex-none text-right">
        <p className={cx("text-[16px] leading-5 font-medium tabular-nums", done ? "text-ink" : "text-sub")}>
          {rate === null ? "$–" : `${done ? "-" : ""}${formatUsd(d.intent.amountIn * rate)}`}
        </p>
        <p className="text-[13px] leading-[18px] text-sub tabular-nums">{hbarText(d.intent.amountIn)} HBAR</p>
      </div>
    </div>
  );
}

function Proof({ d }: { d: DecisionRow }) {
  const advanced = useAdvanced();
  const shown = shownVerdict(d);
  const proof = d.hcsMessageUrl ?? d.hcsUrl;
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-[18px]">
      {proof && d.hcsSequence !== null ? (
        <a href={proof} target="_blank" rel="noreferrer" className="more">
          {advanced ? <span className="font-mono text-[12px]">HCS #{d.hcsSequence}</span> : "Proof on HashScan"}
          <ArrowUpRight size={12} weight="bold" aria-hidden="true" />
        </a>
      ) : (
        <span className="text-sub">{advanced ? "Not on HCS yet" : "Proof on its way"}</span>
      )}
      {d.txUrl ? (
        <a href={d.txUrl} target="_blank" rel="noreferrer" className="more">
          {shown.rule === "onchain_rejected" ? "Rejected trade" : "Trade on HashScan"}
          <ArrowUpRight size={12} weight="bold" aria-hidden="true" />
        </a>
      ) : null}
      {advanced && d.txId ? (
        <span className="font-mono text-[12px] text-sub">
          {d.txId}
          {d.txStatus ? ` · ${d.txStatus}` : ""}
        </span>
      ) : null}
    </p>
  );
}
