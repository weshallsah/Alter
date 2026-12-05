"use client";

import { useEffect, useState } from "react";
import { ErrorNote, ExtLink, SectionTitle, VerdictBadge } from "@/components/bits";
import { ConfirmButton } from "@/components/confirm-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, fmt, timeAgo, useAction, usePoll, type Poll } from "@/lib/client";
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
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : wallet ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{wallet.paused ? "The agent is paused" : "The agent is active"}</p>
              <p className="text-muted-foreground text-xs">
                {wallet.paused
                  ? "The wallet contract rejects every agent trade until you resume."
                  : "Pause stops every agent trade at the contract."}
              </p>
            </div>
            <ConfirmButton
              variant={wallet.paused ? "default" : "destructive"}
              busy={action.busy}
              label={wallet.paused ? "Resume" : "Pause"}
              confirmLabel={wallet.paused ? "Yes, resume the agent" : "Yes, pause the agent"}
              question={
                wallet.paused
                  ? "Resume? This sends setPaused(false) to the vault from your owner account; the agent can trade again inside your limits."
                  : "Pause? This sends setPaused(true) to the vault from your owner account; the contract then rejects every agent trade."
              }
              onConfirm={() => setPaused(!wallet.paused)}
            />
          </div>
          <ErrorNote>{action.error}</ErrorNote>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">Controls appear once a wallet is configured.</p>
      )}
    </div>
  );
}

/** Asks waiting for the owner. Shown at the top of the dashboard while one is pending; otherwise in Activity. */
export function Approvals({ approvals, onAnswered }: { approvals: Poll<{ approvals: ApprovalRow[] }>; onAnswered: () => void }) {
  const action = useAction();
  const list = approvals.data?.approvals ?? [];

  const answer = (a: ApprovalRow, approved: boolean) =>
    action.run(async () => {
      await api(`/approvals/${a.id}`, "POST", { approved });
      approvals.refresh();
      onAnswered();
    });

  const waiting = list.length > 0;

  return (
    <div
      id="approvals"
      className={waiting ? "border-ask bg-ask/10 space-y-3 rounded-lg border-2 p-3" : "space-y-2"}
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>
          <span className={waiting ? "text-foreground" : undefined}>Waiting for you</span>
        </SectionTitle>
        {waiting && <Badge className="bg-ask border-transparent text-white">{list.length} to sign</Badge>}
      </div>
      <ErrorNote>{approvals.error ?? action.error}</ErrorNote>
      {approvals.data === null && !approvals.error && <p className="text-muted-foreground text-sm">Loading…</p>}
      {approvals.data !== null && !waiting && <p className="text-sm">Nothing is waiting for your approval.</p>}
      <ul className="space-y-3 empty:hidden">
        {list.map((a) => (
          <li key={a.id} className="bg-background space-y-2 rounded-md border px-3 py-3">
            <p className="text-base leading-snug font-semibold">
              The agent wants to buy {a.intent.tokenOutSymbol ?? a.intent.tokenOut} with {fmt(a.intent.amountIn)} HBAR
            </p>
            <p className="text-sm">That is above your per-trade limit, so it needs your approval.</p>
            <p className="text-muted-foreground line-clamp-2 text-xs" title={a.card.sentence}>
              Card: {a.card.sentence}
            </p>
            <p className="text-muted-foreground text-xs">
              Asked {timeAgo(a.createdAt)}
              {a.scheduleUrl && (
                <>
                  {" · "}
                  <ExtLink href={a.scheduleUrl} className="text-foreground">
                    Scheduled transaction {a.scheduleId}
                  </ExtLink>
                </>
              )}
            </p>
            {/* The chat pop-up keeps clear of these buttons (data-keep-clear). */}
            <div className="flex flex-wrap gap-2" data-keep-clear>
              <ConfirmButton
                busy={action.busy}
                label="Approve and sign"
                confirmLabel={`Yes, buy with ${fmt(a.intent.amountIn)} HBAR`}
                question={`Approve? Your owner key signs ${a.scheduleId ? `scheduled transaction ${a.scheduleId}` : "an ownerSwap() call"}: the vault buys ${a.intent.tokenOutSymbol ?? a.intent.tokenOut} with ${fmt(a.intent.amountIn)} HBAR, above your per-trade limit.`}
                onConfirm={() => answer(a, true)}
              />
              <ConfirmButton
                variant="outline"
                busy={action.busy}
                label="Reject"
                confirmLabel="Yes, reject"
                question={`Reject? Nothing is bought.${a.scheduleId ? ` The agent then deletes scheduled transaction ${a.scheduleId} on Hedera so it can never be signed.` : ""}`}
                onConfirm={() => answer(a, false)}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className={waiting ? "text-xs" : "text-muted-foreground text-xs"}>
        This is a Hedera scheduled transaction. It runs only when you sign, here or in any Hedera wallet.
      </p>
    </div>
  );
}

const FEED_SHORT = 6;

function Feed({ decisions }: { decisions: Poll<{ decisions: DecisionRow[] }> }) {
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
      <SectionTitle>Decisions</SectionTitle>
      <ErrorNote>{decisions.error}</ErrorNote>
      {list === null && !decisions.error && <p className="text-muted-foreground text-sm">Loading…</p>}
      {list?.length === 0 && (
        <p className="text-muted-foreground text-sm">No decisions yet. One appears here each time an armed card matches the market.</p>
      )}
      <ul className="space-y-2 empty:hidden">
        {shown?.map((d) => (
          <li key={d.id} id={`decision-${d.id}`} className="space-y-1.5 rounded-md border px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <VerdictBadge verdict={d.verdict} event={d.event} txStatus={d.txStatus} />
              <span className="text-sm font-medium tabular-nums">
                {fmt(d.intent.amountIn)} HBAR <span aria-hidden>→</span>
                <span className="sr-only">to</span> {d.intent.tokenOutSymbol ?? d.intent.tokenOut}
              </span>
              <time dateTime={d.createdAt} className="text-muted-foreground ml-auto text-xs">
                {timeAgo(d.createdAt)}
              </time>
            </div>
            <p className="text-sm">{d.explanation}</p>
            <p className="text-muted-foreground line-clamp-2 text-xs" title={d.card.sentence}>
              Card: {d.card.sentence}
            </p>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {d.txUrl && <ExtLink href={d.txUrl}>Transaction{d.txStatus ? ` (${d.txStatus})` : ""}</ExtLink>}
              {d.hcsMessageUrl && <ExtLink href={d.hcsMessageUrl}>HCS entry #{d.hcsSequence}</ExtLink>}
              {d.hcsUrl && <ExtLink href={d.hcsUrl}>Topic on HashScan</ExtLink>}
              {d.hcsSequence === null && <span className="text-refuse">Not written to HCS (the write failed)</span>}
            </p>
          </li>
        ))}
      </ul>
      {list && list.length > FEED_SHORT && (
        <Button size="sm" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the latest ${FEED_SHORT}` : `Show all ${list.length} decisions`}
        </Button>
      )}
    </div>
  );
}

const BY_LABEL: Record<ChainHistoryItem["by"], string> = { agent: "agent", owner: "owner", other: "another account" };

/** The vault's transactions as the chain records them, each tied to the decision and card that sent it. */
function ChainHistory() {
  const history = usePoll<{ items: ChainHistoryItem[] }>("/wallet/history?limit=50", 15_000);
  const list = history.data?.items ?? null;
  const [all, setAll] = useState(false);
  const shown = all ? list : (list?.slice(0, FEED_SHORT) ?? null);
  return (
    <div className="space-y-3">
      <SectionTitle>On-chain history</SectionTitle>
      <p className="text-muted-foreground text-xs">Read from the vault&apos;s contract results and Swapped events on the mirror node.</p>
      <ErrorNote>{history.error}</ErrorNote>
      {list === null && !history.error && <p className="text-muted-foreground text-sm">Loading…</p>}
      {list?.length === 0 && <p className="text-muted-foreground text-sm">The vault has no transactions yet.</p>}
      <ul className="space-y-2 empty:hidden">
        {shown?.map((h) => (
          <li key={h.timestamp} className="space-y-1 rounded-md border px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge className={h.ok ? "bg-allow border-transparent text-white" : "bg-refuse border-transparent text-white"}>
                {h.ok ? "Success" : "Reverted"}
              </Badge>
              <span className="text-sm font-medium">{h.label}</span>
              <time dateTime={h.at} className="text-muted-foreground ml-auto text-xs">
                {timeAgo(h.at)}
              </time>
            </div>
            {h.swap && (
              <p className="text-sm tabular-nums">
                {fmt(h.swap.hbarIn)} HBAR <span aria-hidden>→</span>
                <span className="sr-only">for</span> {fmt(h.swap.amountOut)} {h.swap.symbol}
              </p>
            )}
            {h.error && <p className="text-refuse text-xs">Rejected by the contract: {h.error}</p>}
            <p className="text-muted-foreground text-xs">
              Signed by the {BY_LABEL[h.by]} ({h.from}){h.scheduled ? " · scheduled transaction" : ""}
            </p>
            {h.decision ? (
              <p className="text-xs" title={h.decision.cardSentence}>
                Decision #{h.decision.id} · card <span className="font-mono">{h.decision.cardId.slice(0, 8)}</span>:{" "}
                <span className="text-muted-foreground">{h.decision.cardSentence}</span>
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">Not from an agent decision.</p>
            )}
            {h.txUrl && (
              <p className="text-xs">
                <ExtLink href={h.txUrl}>{h.txId}</ExtLink>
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
    </div>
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
        <CardDescription>What the agent asks you, and what it decided and why. Every decision is also written to Hedera.</CardDescription>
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
            onAnswered={() => {
              decisions.refresh();
              status.refresh();
            }}
          />
        )}
        <hr />
        <Controls status={status} />
        <hr />
        <Feed decisions={decisions} />
        <hr />
        <ChainHistory />
      </CardContent>
    </Card>
  );
}
