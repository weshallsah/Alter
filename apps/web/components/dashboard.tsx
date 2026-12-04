"use client";

import { ActivityPanel } from "@/components/activity-panel";
import { ErrorNote } from "@/components/bits";
import { TeachPanel } from "@/components/teach-panel";
import { WalletPanel } from "@/components/wallet-panel";
import { usePoll } from "@/lib/client";
import type { Status } from "@/lib/types";

function AgentLine({ status }: { status: Status }) {
  const w = status.worker;
  if (!w) return <span>The agent has not started yet.</span>;
  if (w.configured === false) return <span>The agent is idle: {w.missing?.join(", ")} not set in .env.</span>;
  if (w.secondsAgo > 30) return <span className="text-refuse">The agent last checked in {w.secondsAgo}s ago. Is the worker running?</span>;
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

/** The whole dashboard: three panels over data polled every 3 seconds. */
export function Dashboard() {
  const status = usePoll<Status>("/status");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Alter</h1>
          <p className="text-muted-foreground text-sm">Your trading agent, under your Charter. Limits are enforced on-chain.</p>
        </div>
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {status.data ? <AgentLine status={status.data} /> : "Connecting…"}
        </p>
      </div>

      <ErrorNote>{status.error}</ErrorNote>
      <ErrorNote>{status.data?.chainError}</ErrorNote>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <WalletPanel status={status} />
        <TeachPanel status={status} />
        <ActivityPanel status={status} />
      </div>
    </div>
  );
}
