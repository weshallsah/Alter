"use client";

import { useMemo, useState } from "react";
import { ActivityPanel, Approvals } from "@/components/activity-panel";
import { SummaryBar } from "@/components/summary-bar";
import { ChatPanel } from "@/components/chat-panel";
import { ErrorNote } from "@/components/bits";
import { HabitsPanel } from "@/components/habits-panel";
import { MetricsPanel } from "@/components/metrics-panel";
import { Notifications } from "@/components/notifications";
import { SuggestionsPanel } from "@/components/suggestions-panel";
import { TeachPanel } from "@/components/teach-panel";
import { WalletPanel } from "@/components/wallet-panel";
import { usePoll } from "@/lib/client";
import { useConfig } from "@/lib/config";
import type { ApprovalRow, DecisionRow, Proposal, Status } from "@/lib/types";

function AgentLine({ status }: { status: Status }) {
  const w = status.worker;
  if (!w) return <span>The agent has not started yet.</span>;
  if (w.configured === false) return <span>The agent is idle: {w.missing?.join(", ")} not set in .env.</span>;
  if (w.secondsAgo > 30) return <span className="text-refuse">The agent last checked in {w.secondsAgo}s ago. Is the worker running?</span>;
  if (w.agentKey && (w.agentKey.state === "revoked" || w.agentKey.state === "other"))
    return (
      <span className="text-refuse">
        Agent stopped: {w.agentKey.state === "revoked" ? "its key is revoked" : "its key belongs to another account"}. {w.agentKey.message}
      </span>
    );
  const prices = Object.values(w.prices ?? {})
    .map((p) => `1 ${p.symbol} = ${p.priceHbar.toFixed(6)} HBAR`)
    .join(" · ");
  return (
    <span>
      Agent running · watching {w.armedCards ?? 0} armed card{w.armedCards === 1 ? "" : "s"}
      {prices ? ` · ${prices}` : ""}
      {w.lastError ? ` · last error: ${w.lastError}` : ""}
    </span>
  );
}

const STEPS = [
  { name: "Learn", text: "reads your SaucerSwap history" },
  { name: "Propose", text: "one card per habit found" },
  { name: "Prove", text: "replays the card on your past" },
  { name: "Act", text: "the agent trades inside your limits" },
  { name: "Ask", text: "bigger trades wait for your signature" },
];

/** The whole dashboard: Habits (and Teach, the second way to make a card), Activity and Wallet. Status is polled every 3 seconds; the history read behind Habits is not. */
export function Dashboard() {
  const status = usePoll<Status>("/status");
  const config = useConfig();
  const proposals = usePoll<{ proposals: Proposal[] }>("/proposals", 10_000);
  const approvals = usePoll<{ approvals: ApprovalRow[] }>("/approvals");
  const decisions = usePoll<{ decisions: DecisionRow[] }>("/decisions?limit=30");
  const [teachPrefill, setTeachPrefill] = useState<{ text: string; n: number } | null>(null);
  const sendToTeach = (text: string) => {
    setTeachPrefill((p) => ({ text, n: (p?.n ?? 0) + 1 }));
    document.getElementById("teach")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const sources = useMemo(
    () => ({ approvals: approvals.data?.approvals ?? null, proposals: proposals.data?.proposals ?? null, decisions: decisions.data?.decisions ?? null }),
    [approvals.data, proposals.data, decisions.data],
  );

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <div>
            <h1 className="text-2xl font-semibold">Alter</h1>
            <p className="max-w-2xl text-sm">
              Learns how you trade from your own Hedera history, then trades like you, inside rules you sign.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <p className="text-muted-foreground text-xs" aria-live="polite">
              {status.data ? <AgentLine status={status.data} /> : "Connecting…"}
            </p>
            <Notifications sources={sources} />
          </div>
        </div>
        <ol aria-label="How it works" className="text-muted-foreground hidden gap-x-4 gap-y-1 border-y py-2 text-xs sm:grid sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((step, i) => (
            <li key={step.name} className="flex gap-1.5">
              <span className="tabular-nums">{i + 1}.</span>
              <span>
                <span className="text-foreground font-medium">{step.name}:</span> {step.text}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <SummaryBar status={status.data} statusError={status.error} pending={approvals.data ? approvals.data.approvals.length : null} />

      {/* A pending approval is the most important thing on the page: it sits here, full width, until answered. */}
      {(approvals.data?.approvals.length ?? 0) > 0 && (
        <div className="bg-card rounded-lg shadow-md">
          <Approvals
              approvals={approvals}
              onAnswered={() => {
                decisions.refresh();
                status.refresh();
              }}
            />
        </div>
      )}

      {config.data?.demo && (
        <p role="note" className="border-ask/50 bg-ask/10 rounded-md border px-3 py-2 text-sm">
          <span className="font-semibold">Demo data.</span> Demo mode is on (ALTER_DEMO=1): seeded demo trades and the saved sample history
          may appear, and each is labelled. Turn ALTER_DEMO off to see live data only.
        </p>
      )}
      {config.data?.warnings.map((w) => (
        <ErrorNote key={w}>{w}</ErrorNote>
      ))}
      <ErrorNote>{status.error}</ErrorNote>
      <ErrorNote>{status.data?.chainError}</ErrorNote>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-5">
          <SuggestionsPanel proposals={proposals} />
          <HabitsPanel />
          <TeachPanel status={status} prefill={teachPrefill} />
        </div>
        <div className="min-w-0 space-y-4 lg:col-span-4">
          <ActivityPanel status={status} approvals={approvals} decisions={decisions} />
          <ChatPanel llmConfigured={status.data?.llmConfigured ?? true} onCardRequest={sendToTeach} />
        </div>
        <div className="min-w-0 lg:col-span-3">
          <WalletPanel status={status} />
        </div>
      </div>

      <MetricsPanel />
    </div>
  );
}
