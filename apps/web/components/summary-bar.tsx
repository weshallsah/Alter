"use client";

import { fmt } from "@/lib/client";
import { agentStatus } from "@/lib/plain";
import type { Status } from "@/lib/types";

const toneClass = { ok: "text-allow", warn: "text-ask", bad: "text-refuse" } as const;

function Tile({ label, children, href, className }: { label: string; children: React.ReactNode; href: string; className?: string }) {
  return (
    <a href={href} className={`bg-card block min-w-0 rounded-lg border px-3 py-2.5 hover:border-foreground/30 ${className ?? ""}`}>
      <span className="text-muted-foreground block text-xs">{label}</span>
      <span className="block text-base font-semibold tabular-nums">{children}</span>
    </a>
  );
}

/** The four things the owner checks first: money in the wallet, spent today against the daily limit, the agent, and approvals waiting. */
export function SummaryBar({ status, statusError, pending }: { status: Status | null; statusError: string | null; pending: number | null }) {
  const w = status?.wallet ?? null;
  const agent = agentStatus(status);
  const pct = w && w.dailyCap > 0 ? Math.min(100, (w.spentToday / w.dailyCap) * 100) : 0;
  const unknown = status === null ? (statusError ? "Unavailable" : "Loading…") : "Not set up";
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Tile label="Money in the wallet" href="#wallet">
        {w ? `${fmt(w.balanceHbar, 2)} HBAR` : unknown}
      </Tile>
      <Tile label="Spent today" href="#limits">
        {w ? (
          <>
            {fmt(w.spentToday, 2)} of {fmt(w.dailyCap, 2)} HBAR
            <span
              role="meter"
              aria-label="Share of today's spending limit used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
              className="bg-muted mt-1.5 block h-2 overflow-hidden rounded-full"
            >
              <span className={`block h-full ${pct >= 100 ? "bg-refuse" : pct >= 80 ? "bg-ask" : "bg-allow"}`} style={{ width: `${pct}%` }} />
            </span>
            <span className="text-muted-foreground mt-1 block text-xs font-normal">
              {pct >= 100 ? "Daily limit reached" : `${fmt(Math.max(0, w.dailyCap - w.spentToday), 2)} HBAR left today`}
            </span>
          </>
        ) : (
          unknown
        )}
      </Tile>
      <Tile label="Agent" href="#controls">
        <span className={toneClass[agent.tone]}>{agent.word}</span>
        <span className="text-muted-foreground block text-xs font-normal">{agent.detail}</span>
      </Tile>
      <Tile label="Needs your approval" href="#approvals" className={pending ? "border-ask bg-ask/10 border-2" : undefined}>
        {pending === null ? "Loading…" : pending === 0 ? "Nothing right now" : <span className="text-ask">{pending} waiting</span>}
      </Tile>
    </section>
  );
}
