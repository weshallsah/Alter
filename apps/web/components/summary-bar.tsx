"use client";

import { fmt } from "@/lib/client";
import { agentState } from "@/lib/agent-state";
import type { Status } from "@/lib/types";

const toneClass = { ok: "text-allow", warn: "text-ask", bad: "text-refuse" } as const;

function Tile({ label, children, href, className }: { label: string; children: React.ReactNode; href: string; className?: string }) {
  return (
    <a href={href} className={`bg-card block min-w-0 rounded-lg border px-3 py-2 hover:border-foreground/30 ${className ?? ""}`}>
      <span className="text-muted-foreground block text-xs">{label}</span>
      <span className="block truncate text-base font-semibold tabular-nums">{children}</span>
    </a>
  );
}

/** The four things the owner checks first: balance, cap used today, agent status, pending approvals. */
export function SummaryBar({ status, statusError, pending }: { status: Status | null; statusError: string | null; pending: number | null }) {
  const w = status?.wallet ?? null;
  const agent = agentState(status);
  const capPct = w && w.dailyCap > 0 ? Math.min(100, (w.spentToday / w.dailyCap) * 100) : 0;
  const unknown = status === null ? (statusError ? "–" : "…") : "–";
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Tile label="Vault balance" href="#wallet">
        {w ? `${fmt(w.balanceHbar, 2)} HBAR` : unknown}
      </Tile>
      <Tile label="Cap used today" href="#wallet">
        {w ? (
          <>
            {fmt(w.spentToday, 2)} / {fmt(w.dailyCap, 2)} HBAR
            <span className="bg-muted mt-1 block h-1.5 overflow-hidden rounded-full" aria-hidden>
              <span className={`block h-full ${capPct >= 100 ? "bg-refuse" : "bg-foreground/70"}`} style={{ width: `${capPct}%` }} />
            </span>
          </>
        ) : (
          unknown
        )}
      </Tile>
      <Tile label="Agent" href="#activity">
        <span className={toneClass[agent.tone]}>{agent.text}</span>
      </Tile>
      <Tile label="Pending approvals" href="#approvals" className={pending ? "border-ask bg-ask/10 border-2" : undefined}>
        {pending === null ? "…" : pending === 0 ? "None" : <span className="text-ask">{pending} waiting</span>}
      </Tile>
    </section>
  );
}
