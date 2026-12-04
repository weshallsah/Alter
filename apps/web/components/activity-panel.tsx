"use client";

import { ErrorNote, ExtLink, Row, SectionTitle, VerdictBadge } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, fmt, timeAgo, useAction, usePoll, type Poll } from "@/lib/client";
import type { ApprovalRow, DecisionRow, Status } from "@/lib/types";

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
    <div className="space-y-3">
      <SectionTitle>Controls</SectionTitle>
      {wallet ? (
        <>
          <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-3">
            <div>
              <p className="text-sm font-medium">{wallet.paused ? "The agent is paused" : "The agent is active"}</p>
              <p className="text-muted-foreground text-xs">
                {wallet.paused
                  ? "The wallet contract rejects every agent trade until you resume."
                  : "Pause stops every agent trade at the contract."}
              </p>
            </div>
            <Button
              variant={wallet.paused ? "default" : "destructive"}
              disabled={action.busy}
              onClick={() => setPaused(!wallet.paused)}
            >
              {action.busy ? "Waiting for Hedera…" : wallet.paused ? "Resume" : "Pause"}
            </Button>
          </div>
          <ErrorNote>{action.error}</ErrorNote>
          <div className="space-y-1.5">
            <Row label="Per-trade limit">
              <span className="tabular-nums">{fmt(wallet.perTradeLimit)} HBAR</span>
            </Row>
            <Row label="Daily cap">
              <span className="tabular-nums">{fmt(wallet.dailyCap)} HBAR</span>
            </Row>
            <Row label="Max slippage">
              {s?.charter ? `${fmt(s.charter.maxSlippageBps / 100, 2)}%` : "–"}
              <span className="text-muted-foreground"> (checked by the agent)</span>
            </Row>
            <p className="text-muted-foreground text-xs">
              Pause, the token list, the per-trade limit and the daily cap are enforced by the wallet contract. Change
              them in the Charter.
            </p>
          </div>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">Controls appear once a wallet is configured.</p>
      )}
    </div>
  );
}

function Approvals({ approvals, onAnswered }: { approvals: Poll<{ approvals: ApprovalRow[] }>; onAnswered: () => void }) {
  const action = useAction();
  const list = approvals.data?.approvals ?? [];

  const answer = (a: ApprovalRow, approved: boolean) =>
    action.run(async () => {
      await api(`/approvals/${a.id}`, "POST", { approved });
      approvals.refresh();
      onAnswered();
    });

  return (
    <div className="space-y-3">
      <SectionTitle>Waiting for you</SectionTitle>
      <ErrorNote>{approvals.error ?? action.error}</ErrorNote>
      {list.length === 0 && <p className="text-muted-foreground text-sm">Nothing is waiting for your approval.</p>}
      <ul className="space-y-3">
        {list.map((a) => (
          <li key={a.id} className="border-ask/50 bg-ask/10 space-y-2 rounded-md border px-3 py-3">
            <p className="text-sm font-medium">
              The agent wants to buy {a.intent.tokenOutSymbol ?? a.intent.tokenOut} with {fmt(a.intent.amountIn)} HBAR
            </p>
            <p className="text-sm">That is above your per-trade limit, so it needs your approval.</p>
            <p className="text-muted-foreground text-xs">
              Card: {a.card.sentence} · {timeAgo(a.createdAt)}
            </p>
            {a.scheduleUrl && (
              <p className="text-xs">
                <ExtLink href={a.scheduleUrl}>Scheduled transaction {a.scheduleId}</ExtLink>
                <span className="text-muted-foreground"> runs only if you sign it.</span>
              </p>
            )}
            <div className="flex gap-2">
              <Button disabled={action.busy} onClick={() => answer(a, true)}>
                {action.busy ? "Waiting for Hedera…" : "Approve"}
              </Button>
              <Button variant="outline" disabled={action.busy} onClick={() => answer(a, false)}>
                Reject
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Feed({ decisions }: { decisions: Poll<{ decisions: DecisionRow[] }> }) {
  const list = decisions.data?.decisions ?? null;
  return (
    <div className="space-y-3">
      <SectionTitle>Decisions</SectionTitle>
      <ErrorNote>{decisions.error}</ErrorNote>
      {list === null && !decisions.error && <p className="text-muted-foreground text-sm">Loading…</p>}
      {list?.length === 0 && (
        <p className="text-muted-foreground text-sm">No decisions yet. One appears here each time an armed card matches the market.</p>
      )}
      <ul className="space-y-3">
        {list?.map((d) => (
          <li key={d.id} className="space-y-1.5 rounded-md border px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <VerdictBadge verdict={d.verdict} event={d.event} />
              <span className="text-muted-foreground text-xs">
                {fmt(d.intent.amountIn)} HBAR → {d.intent.tokenOutSymbol ?? d.intent.tokenOut} · {timeAgo(d.createdAt)}
              </span>
            </div>
            <p className="text-sm">{d.explanation}</p>
            <p className="text-muted-foreground text-xs">Card: {d.card.sentence}</p>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {d.txUrl && <ExtLink href={d.txUrl}>Transaction{d.txStatus ? ` (${d.txStatus})` : ""}</ExtLink>}
              {d.hcsMessageUrl && <ExtLink href={d.hcsMessageUrl}>HCS entry #{d.hcsSequence}</ExtLink>}
              {d.hcsUrl && <ExtLink href={d.hcsUrl}>Topic on HashScan</ExtLink>}
              {d.hcsSequence === null && <span className="text-refuse">Not written to HCS (the write failed)</span>}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ActivityPanel({ status }: { status: Poll<Status> }) {
  const approvals = usePoll<{ approvals: ApprovalRow[] }>("/approvals");
  const decisions = usePoll<{ decisions: DecisionRow[] }>("/decisions?limit=30");
  return (
    <Card id="activity">
      <CardHeader>
        <CardTitle>Activity and controls</CardTitle>
        <CardDescription>What the agent decided and why. Every entry is also written to Hedera.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <Controls status={status} />
        <hr />
        <Approvals
          approvals={approvals}
          onAnswered={() => {
            decisions.refresh();
            status.refresh();
          }}
        />
        <hr />
        <Feed decisions={decisions} />
      </CardContent>
    </Card>
  );
}
