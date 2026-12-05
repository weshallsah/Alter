"use client";

import { useEffect, useState } from "react";
import { Empty, ErrorNote, ExtLink, Loading, SectionTitle, Term, VerdictBadge, When } from "@/components/bits";
import { ConfirmButton } from "@/components/confirm-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, fmt, useAction, usePoll, type Poll } from "@/lib/client";
import { FEES, approvalSentence, decisionSentence } from "@/lib/plain";
import { REVEAL_EVENT } from "@/lib/reveal";
import type { ApprovalRow, ChainHistoryItem, DecisionRow, Status } from "@/lib/types";

function Controls({ status }: { status: Poll<Status> }) {
  const s = status.data;
  const wallet = s?.wallet ?? null;
  const action = useAction();

  const setPaused = (paused: boolean) =>
    action.run(async () => {
      await api("/wallet/pause", "POST", { paused });
      status.refresh();
    });

  return (
    <div id="controls" className="space-y-3">
      <SectionTitle>Controls</SectionTitle>
      {status.data === null && !status.error ? (
        <Loading>Checking whether the agent is paused…</Loading>
      ) : wallet ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{wallet.paused ? "The agent is paused" : "The agent is active"}</p>
              <p className="text-muted-foreground text-xs">
                {wallet.paused ? "It buys nothing until you resume. Your money stays in the wallet." : "Pausing stops every purchase straight away. Your money stays in the wallet."}
              </p>
            </div>
            <ConfirmButton
              variant={wallet.paused ? "default" : "destructive"}
              busy={action.busy}
              label={wallet.paused ? "Resume the agent" : "Pause the agent"}
              confirmLabel={wallet.paused ? "Yes, resume" : "Yes, pause"}
              question={
                wallet.paused
                  ? `Resume the agent? It can buy again, only inside your rules. This is one Hedera transaction from your account; the network fee is ${FEES.setting}.`
                  : `Pause the agent? The wallet contract will refuse every purchase until you resume. Nothing is sold and no money moves. This is one Hedera transaction from your account; the network fee is ${FEES.setting}.`
              }
              onConfirm={() => setPaused(!wallet.paused)}
            />
          </div>
          <ErrorNote>{action.error}</ErrorNote>
        </>
      ) : (
        <Empty title="No wallet yet">The pause button appears once a wallet is set up.</Empty>
      )}
    </div>
  );
}

/** Requests waiting for the owner. Shown at the top of the dashboard while one is pending; otherwise in Activity. */
export function Approvals({
  approvals,
  perTradeLimit,
  onAnswered,
}: {
  approvals: Poll<{ approvals: ApprovalRow[] }>;
  perTradeLimit: number | null;
  onAnswered: () => void;
}) {
  const action = useAction();
  const list = approvals.data?.approvals ?? [];
  // Re-render each 30 seconds so "expires in N minutes" stays true.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const answer = (a: ApprovalRow, approved: boolean) =>
    action.run(async () => {
      await api(`/approvals/${a.id}`, "POST", { approved });
      approvals.refresh();
      onAnswered();
    });

  const waiting = list.length > 0;

  return (
    <div id="approvals" className={waiting ? "border-ask bg-ask/10 space-y-3 rounded-lg border-2 p-3 sm:p-4" : "space-y-2"} aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        {waiting ? <h2 className="text-lg font-semibold">Needs your approval</h2> : <SectionTitle>Needs your approval</SectionTitle>}
        {waiting && <Badge className="bg-ask border-transparent text-white">{list.length} waiting</Badge>}
      </div>
      <ErrorNote>{approvals.error ?? action.error}</ErrorNote>
      {approvals.data === null && !approvals.error && <Loading>Checking for requests…</Loading>}
      {approvals.data !== null && !waiting && <p className="text-sm">Nothing needs your approval. When the agent wants to spend more than your per-trade limit, it asks here first.</p>}
      <ul className="space-y-3 empty:hidden">
        {list.map((a) => {
          const s = approvalSentence(a, perTradeLimit, now);
          const token = a.intent.tokenOutSymbol ?? a.intent.tokenOut;
          return (
            <li key={a.id} className="bg-background space-y-2 rounded-md border px-3 py-3">
              <p className="text-base leading-snug font-semibold">{s.what}</p>
              <p className="text-sm">{s.why}</p>
              <p className="text-sm font-medium">{s.expires}</p>
              <p className="text-muted-foreground text-xs">
                Asked <When iso={a.createdAt} />
                {a.scheduleUrl && (
                  <>
                    {" · "}
                    <ExtLink href={a.scheduleUrl}>See the prepared trade on HashScan</ExtLink>
                  </>
                )}
              </p>
              {/* The chat pop-up keeps clear of these buttons (data-keep-clear). */}
              <div className="flex flex-wrap gap-2" data-keep-clear>
                <ConfirmButton
                  busy={action.busy}
                  label="Approve"
                  confirmLabel={`Yes, buy ${token}`}
                  question={`Approve? Your wallet spends ${fmt(a.intent.amountIn)} HBAR on ${token} right away, at the market price. You sign the trade the agent prepared; the network fee is ${a.scheduleId ? FEES.sign : FEES.big}, paid from your account.`}
                  onConfirm={() => answer(a, true)}
                />
                <ConfirmButton
                  variant="outline"
                  busy={action.busy}
                  label="Reject"
                  confirmLabel="Yes, reject"
                  question={`Reject? Nothing is bought and it costs you nothing.${a.scheduleId ? " The agent cancels the prepared trade so it can never be signed." : ""}`}
                  onConfirm={() => answer(a, false)}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const FEED_SHORT = 6;
const toneDot = { ok: "bg-allow", warn: "bg-ask", bad: "bg-refuse" } as const;

/** What the agent did, newest first, one sentence each. The HashScan and log links are details. */
function Timeline({ decisions }: { decisions: Poll<{ decisions: DecisionRow[] }> }) {
  const list = decisions.data?.decisions ?? null;
  const [all, setAll] = useState(false);
  const shown = all ? list : (list?.slice(0, FEED_SHORT) ?? null);
  // A link from the chat to an older decision expands the list so the decision is on the page.
  useEffect(() => {
    const onReveal = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (id.startsWith("decision-") && !list?.slice(0, FEED_SHORT).some((d) => `decision-${d.id}` === id)) setAll(true);
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [list]);
  return (
    <div className="space-y-3">
      <SectionTitle>What your agent did</SectionTitle>
      <ErrorNote>{decisions.error}</ErrorNote>
      {list === null && !decisions.error && <Loading>Loading what your agent did…</Loading>}
      {list?.length === 0 && <Empty title="Nothing yet">Each time a habit you turned on matches the market, what the agent did appears here.</Empty>}
      <ol className="space-y-2 empty:hidden">
        {shown?.map((d) => {
          const line = decisionSentence(d);
          return (
            <li key={d.id} id={`decision-${d.id}`} className="flex gap-3 rounded-md border px-3 py-2.5">
              <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-full ${toneDot[line.tone]}`} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm">{line.text}</p>
                <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <VerdictBadge verdict={d.verdict} event={d.event} txStatus={d.txStatus} />
                  <When iso={d.createdAt} />
                  <span>· #{d.id}</span>
                </p>
                <details className="text-xs">
                  <summary className="text-muted-foreground inline-flex min-h-8 items-center underline decoration-dotted underline-offset-4">Details</summary>
                  <div className="mt-1 space-y-1">
                    <p>{d.explanation}</p>
                    <p className="text-muted-foreground">Habit: {d.card.sentence}</p>
                    <p className="flex flex-wrap gap-x-4 gap-y-1">
                      {d.txUrl && <ExtLink href={d.txUrl}>Transaction on HashScan{d.txStatus && d.txStatus !== "SUCCESS" ? ` (${d.txStatus})` : ""}</ExtLink>}
                      {d.hcsMessageUrl && <ExtLink href={d.hcsMessageUrl}>Public log entry #{d.hcsSequence}</ExtLink>}
                      {d.hcsSequence === null && <span className="text-refuse">Not written to the public log (the write failed)</span>}
                    </p>
                  </div>
                </details>
              </div>
            </li>
          );
        })}
      </ol>
      {list && list.length > FEED_SHORT && (
        <Button size="sm" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the latest ${FEED_SHORT}` : `Show all ${list.length}`}
        </Button>
      )}
      <p className="text-muted-foreground text-xs">
        Every decision is also written to a <Term meaning="Hedera Consensus Service: a public, timestamped log anyone can read">public log on Hedera</Term>.
      </p>
    </div>
  );
}

const BY_LABEL: Record<ChainHistoryItem["by"], string> = { agent: "the agent", owner: "you", other: "another account" };

/** The vault's transactions as the chain records them, each tied to the decision and card that sent it. */
function ChainHistory() {
  const history = usePoll<{ items: ChainHistoryItem[] }>("/wallet/history?limit=50", 15_000);
  const list = history.data?.items ?? null;
  const [all, setAll] = useState(false);
  const shown = all ? list : (list?.slice(0, FEED_SHORT) ?? null);
  return (
    <details className="space-y-3">
      <summary className="inline-flex min-h-10 items-center text-sm font-medium underline decoration-dotted underline-offset-4">
        Wallet transactions on Hedera{list ? ` (${list.length})` : ""}
      </summary>
      <p className="text-muted-foreground mt-2 text-xs">Every transaction of the wallet contract, read from Hedera&apos;s public records.</p>
      <ErrorNote>{history.error}</ErrorNote>
      {list === null && !history.error && <Loading>Reading the wallet&apos;s transactions…</Loading>}
      {list?.length === 0 && <Empty title="No transactions yet">They appear here once money is added or the agent buys something.</Empty>}
      <ul className="mt-2 space-y-2 empty:hidden">
        {shown?.map((h) => (
          <li key={h.timestamp} className="space-y-1 rounded-md border px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge className={h.ok ? "bg-allow border-transparent text-white" : "bg-refuse border-transparent text-white"}>{h.ok ? "Done" : "Refused"}</Badge>
              <span className="text-sm font-medium">{h.label}</span>
              <When iso={h.at} className="text-muted-foreground ml-auto text-xs" />
            </div>
            {h.swap && (
              <p className="text-sm tabular-nums">
                {fmt(h.swap.hbarIn)} HBAR <span aria-hidden>→</span>
                <span className="sr-only">for</span> {fmt(h.swap.amountOut)} {h.swap.symbol}
              </p>
            )}
            {h.error && <p className="text-refuse text-xs">The wallet contract refused it: {h.error}</p>}
            <p className="text-muted-foreground text-xs">
              Sent by {BY_LABEL[h.by]} ({h.from}){h.scheduled ? " · a trade you approved" : ""}
              {h.decision ? ` · decision #${h.decision.id}` : ""}
            </p>
            {h.txUrl && (
              <p className="text-xs">
                <ExtLink href={h.txUrl}>See it on HashScan</ExtLink>
              </p>
            )}
          </li>
        ))}
      </ul>
      {list && list.length > FEED_SHORT && (
        <Button size="sm" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the latest ${FEED_SHORT}` : `Show all ${list.length} transactions`}
        </Button>
      )}
    </details>
  );
}

/** Approvals and decisions are polled by the dashboard and shared with the notifications. */
export function ActivityPanel({
  status,
  approvals,
  decisions,
}: {
  status: Poll<Status>;
  approvals: Poll<{ approvals: ApprovalRow[] }>;
  decisions: Poll<{ decisions: DecisionRow[] }>;
}) {
  return (
    <Card id="activity">
      <CardHeader>
        <CardTitle className="text-lg">Activity</CardTitle>
        <CardDescription>What your agent did and why, newest first, and the button to pause it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {(approvals.data?.approvals.length ?? 0) > 0 ? (
          <p className="text-sm">
            <a href="#approvals" className="text-ask font-medium underline">
              {approvals.data!.approvals.length} waiting for your approval
            </a>{" "}
            at the top of the page.
          </p>
        ) : (
          <Approvals
            approvals={approvals}
            perTradeLimit={status.data?.wallet?.perTradeLimit ?? null}
            onAnswered={() => {
              decisions.refresh();
              status.refresh();
            }}
          />
        )}
        <hr />
        <Controls status={status} />
        <hr />
        <Timeline decisions={decisions} />
        <hr />
        <ChainHistory />
      </CardContent>
    </Card>
  );
}
