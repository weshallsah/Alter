"use client";

import { useMemo } from "react";
import { ActivityPanel, Approvals } from "@/components/activity-panel";
import { SummaryBar } from "@/components/summary-bar";
import { ErrorNote } from "@/components/bits";
import { HabitsPanel } from "@/components/habits-panel";
import { MetricsPanel } from "@/components/metrics-panel";
import { Notifications } from "@/components/notifications";
import { SuggestionsPanel } from "@/components/suggestions-panel";
import { TeachPanel } from "@/components/teach-panel";
import { WalletPanel } from "@/components/wallet-panel";
import { usePoll } from "@/lib/client";
import { useConfig } from "@/lib/config";
import { firstRunSteps } from "@/lib/plain";
import { reveal } from "@/lib/reveal";
import type { ApprovalRow, DecisionRow, Proposal, Status } from "@/lib/types";

const STEPS = [
  { name: "Learn", text: "looks at your past trades" },
  { name: "Suggest", text: "finds your buying habits" },
  { name: "Check", text: "shows what each habit would have done" },
  { name: "Act", text: "buys for you, only inside your rules" },
  { name: "Ask", text: "bigger buys wait for your OK" },
];

/** A short checklist at the top until the three setup steps are done. Each step links to where it is done. */
function FirstRun({ status }: { status: Status | null }) {
  const steps = firstRunSteps(status);
  if (!steps || steps.every((s) => s.done)) return null;
  const left = steps.filter((s) => !s.done).length;
  return (
    <section aria-labelledby="first-run-title" className="bg-card space-y-3 rounded-lg border-2 px-4 py-3">
      <div>
        <h2 id="first-run-title" className="font-semibold">
          Get started
        </h2>
        <p className="text-muted-foreground text-sm">
          {left === 1 ? "One step left" : `${left} steps left`} before your agent can buy for you.
        </p>
      </div>
      <ol className="grid gap-2 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.key} className={`flex items-start gap-3 rounded-md border px-3 py-2.5 ${s.done ? "bg-secondary/50" : "bg-background"}`}>
            <span
              aria-hidden
              className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.done ? "bg-allow text-white" : "border-foreground/40 border-2"}`}
            >
              {s.done ? "✓" : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${s.done ? "text-muted-foreground line-through" : ""}`}>
                {s.label}
                <span className="sr-only">{s.done ? " (done)" : " (to do)"}</span>
              </p>
              <p className="text-muted-foreground text-xs">{s.hint}</p>
              {!s.done && (
                <a
                  href={s.href}
                  onClick={(e) => {
                    e.preventDefault();
                    reveal(s.href);
                  }}
                  className="mt-1 inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4"
                >
                  {s.key === "fund" ? "Add money" : s.key === "limits" ? "Set your rules" : "See your habits"}
                  <span aria-hidden> →</span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The whole dashboard: Habits (and Teach), Activity and Wallet. Status is polled every 3 seconds; the history read behind Habits is not. */
export function Dashboard() {
  const status = usePoll<Status>("/status");
  const config = useConfig();
  const proposals = usePoll<{ proposals: Proposal[] }>("/proposals", 10_000);
  const approvals = usePoll<{ approvals: ApprovalRow[] }>("/approvals");
  const decisions = usePoll<{ decisions: DecisionRow[] }>("/decisions?limit=30");
  const sources = useMemo(
    () => ({ approvals: approvals.data?.approvals ?? null, proposals: proposals.data?.proposals ?? null, decisions: decisions.data?.decisions ?? null }),
    [approvals.data, proposals.data, decisions.data],
  );
  const worker = status.data?.worker ?? null;
  const prices = Object.values(worker?.prices ?? {});

  return (
    <div id="top" className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div>
            <h1 className="text-2xl font-semibold">Your trading agent</h1>
            <p className="max-w-2xl text-sm">
              Alter learns how you like to buy from your own past trades, then buys for you, only inside the rules you set. Bigger buys wait for your OK.
            </p>
          </div>
          <Notifications sources={sources} />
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
      {(prices.length > 0 || worker?.lastError) && (
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {prices.length > 0 && <>Prices it is watching: {prices.map((p) => `1 ${p.symbol} = ${p.priceHbar.toFixed(6)} HBAR`).join(" · ")}. </>}
          {worker?.lastError && <span className="text-refuse">Last problem the agent hit: {worker.lastError}</span>}
        </p>
      )}

      {/* A pending approval is the most important thing on the page: it sits here, full width, until answered. */}
      {(approvals.data?.approvals.length ?? 0) > 0 && (
        <div className="bg-card rounded-lg shadow-md">
          <Approvals
            approvals={approvals}
            perTradeLimit={status.data?.wallet?.perTradeLimit ?? null}
            onAnswered={() => {
              decisions.refresh();
              status.refresh();
            }}
          />
        </div>
      )}

      <FirstRun status={status.data} />

      {config.data?.demo && (
        <p role="note" className="border-ask/50 bg-ask/10 rounded-md border px-3 py-2 text-sm">
          <span className="font-semibold">Demo data.</span> Demo mode is on (ALTER_DEMO=1): practice trades made by a script and a saved sample history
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
          <TeachPanel status={status} />
        </div>
        <div className="min-w-0 space-y-4 lg:col-span-4">
          <ActivityPanel status={status} approvals={approvals} decisions={decisions} />
        </div>
        <div className="min-w-0 lg:col-span-3">
          <WalletPanel status={status} />
        </div>
      </div>

      <MetricsPanel />
    </div>
  );
}
