"use client";

import { ErrorNote, SectionTitle, StatTile } from "@/components/bits";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fmt, usePoll } from "@/lib/client";
import type { OverallMetrics } from "@/lib/types";

/** Plain words for each refusal reason. */
const REASON: Record<string, string> = {
  paused: "Wallet paused",
  token_banned: "Token banned in the Charter",
  token_allowlisted: "Token not on the allowlist",
  slippage: "Price impact over the slippage limit",
  daily_cap: "Over the daily cap",
  per_trade_limit: "Over the per-trade limit",
  onchain_rejected: "Rejected by the wallet contract",
  unknown: "No reason recorded",
};

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

/** Agent spend per UTC day against the cap in force that day: a table with a meter per row. */
function CapByDay({ rows }: { rows: OverallMetrics["capByDay"] }) {
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">The agent has not spent anything yet.</p>;
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Daily cap used by the agent, per UTC day</caption>
      <thead>
        <tr className="text-muted-foreground text-left text-xs">
          <th scope="col" className="py-1 font-normal">Day (UTC)</th>
          <th scope="col" className="py-1 font-normal">Used</th>
          <th scope="col" className="w-2/5 py-1 font-normal">
            <span className="sr-only">Share of the cap</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const share = r.capHbar ? Math.min(1, r.agentSpentHbar / r.capHbar) : null;
          return (
            <tr key={r.day} className="border-t">
              <td className="py-1.5">{day(r.day)}</td>
              <td className="py-1.5 tabular-nums">
                {fmt(r.agentSpentHbar)} of {r.capHbar === null ? "?" : fmt(r.capHbar)} HBAR
              </td>
              <td className="py-1.5">
                {share !== null && (
                  <div
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(share * 100)}
                    aria-label={`${Math.round(share * 100)}% of the daily cap`}
                    className="bg-muted h-2 w-full overflow-hidden rounded-full"
                  >
                    <div className={share >= 1 ? "bg-refuse h-full" : "bg-foreground/70 h-full"} style={{ width: `${share * 100}%` }} />
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * What the agent's wallet has done, from the chain (the vault's Swapped and LimitsSet events)
 * and the decisions table. Counts and amounts only: no profit, no return, no comparison with
 * any strategy. Per-card metrics stay with each card in the Habits panel.
 */
export function MetricsPanel() {
  const poll = usePoll<{ metrics: OverallMetrics }>("/metrics", 15_000);
  const m = poll.data?.metrics ?? null;

  return (
    <Card id="metrics">
      <CardHeader>
        <CardTitle className="text-lg">Metrics</CardTitle>
        <CardDescription>
          What the wallet has done: swaps and amounts read from the vault&apos;s events on Hedera, asks and refusals from the agent&apos;s
          decisions. Each card&apos;s own operational metrics are shown with the card.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <ErrorNote>{poll.error}</ErrorNote>
        {!m && !poll.error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {m && (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <StatTile label="Trades" value={m.trades.total} note={`${m.trades.byAgent} by the agent · ${m.trades.ownerSigned} owner-signed`} />
              <StatTile label="HBAR spent" value={fmt(m.hbarSpent)} unit="HBAR" />
              <StatTile label="Asks" value={m.asks.asked} note={`${m.asks.approved} approved · ${m.asks.rejected} rejected · ${m.asks.pending} waiting`} />
              <StatTile label="Refusals" value={m.refusals.reduce((n, r) => n + r.count, 0)} note="checks and contract" />
            </dl>

            <div className="space-y-2">
              <SectionTitle>Tokens acquired</SectionTitle>
              {m.tokens.length === 0 ? (
                <p className="text-muted-foreground text-sm">No token has been bought yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-sm">
                    <caption className="sr-only">Tokens acquired, average buy price and current pool price</caption>
                    <thead>
                      <tr className="text-muted-foreground text-left text-xs">
                        <th scope="col" className="py-1 font-normal">Token</th>
                        <th scope="col" className="py-1 text-right font-normal">Acquired</th>
                        <th scope="col" className="py-1 text-right font-normal">Average buy price</th>
                        <th scope="col" className="py-1 text-right font-normal">Current pool price</th>
                        <th scope="col" className="py-1 text-right font-normal">Held now</th>
                        <th scope="col" className="py-1 text-right font-normal">Value at current pool price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.tokens.map((t) => (
                        <tr key={t.tokenId} className="border-t tabular-nums">
                          <th scope="row" className="py-1.5 text-left font-medium">
                            {t.symbol} <span className="text-muted-foreground text-xs font-normal">{t.tokenId}</span>
                          </th>
                          <td className="py-1.5 text-right">
                            {fmt(t.acquired)} <span className="text-muted-foreground text-xs">for {fmt(t.hbarSpent)} HBAR</span>
                          </td>
                          <td className="py-1.5 text-right">{t.averageBuyPriceHbar === null ? "–" : `${fmt(t.averageBuyPriceHbar, 6)} HBAR`}</td>
                          <td className="py-1.5 text-right">{t.currentPoolPriceHbar === null ? "unavailable" : `${fmt(t.currentPoolPriceHbar, 6)} HBAR`}</td>
                          <td className="py-1.5 text-right">{fmt(t.holding)}</td>
                          <td className="py-1.5 text-right">{t.valueAtCurrentPoolPriceHbar === null ? "–" : `${fmt(t.valueAtCurrentPoolPriceHbar, 2)} HBAR`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-muted-foreground text-xs">
                Prices are HBAR per token. The current pool price is the SaucerSwap pool&apos;s price now; value at current pool price is what
                is held now times that price, not what a sale would get.
              </p>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2">
                <SectionTitle>Daily cap used</SectionTitle>
                <CapByDay rows={m.capByDay} />
                <p className="text-muted-foreground text-xs">Agent swaps only: owner-signed swaps do not count against the cap.</p>
              </div>
              <div className="space-y-2">
                <SectionTitle>Refusals by reason</SectionTitle>
                {m.refusals.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No trade has been refused.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {m.refusals.map((r) => (
                      <li key={r.reason} className="flex justify-between gap-3 border-t py-1.5">
                        <span>{REASON[r.reason] ?? r.reason}</span>
                        <span className="tabular-nums">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {m.since && (
              <p className="text-muted-foreground text-xs">
                Since this vault was deployed ({new Date(m.since).toLocaleString()}). Decisions made for an earlier vault are not counted.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
