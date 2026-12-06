"use client";

import type { AgentSummary } from "@alter/core";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/cx";
import { useNow } from "@/lib/hooks";
import type { CardRow } from "@/lib/types";
import { ago } from "./model";
import { CHECK_LABEL, OUTCOME_LABEL, minutes } from "./sentence";
import { Empty, PanelError, SmallChip, TokenLogo, VerdictChip } from "./ui";

type SummaryCard = AgentSummary["cards"][number];

const STATUS: Record<string, string> = { armed: "On", paused: "Paused", pending_allow: "Waits for allowlist", draft: "Draft", rejected: "Rejected" };

const ruleLabel = (rule: string | null) => (rule ? (CHECK_LABEL[rule as keyof typeof CHECK_LABEL] ?? rule.replace(/_/g, " ")) : null);

/** One row per card: what the agent last saw and did with it. */
export function CardsTable({
  index,
  className,
  cards,
  rows,
  symbols,
  error,
}: {
  index: number;
  className?: string;
  cards: SummaryCard[] | null;
  rows: CardRow[] | null;
  symbols: Record<string, string>;
  error: string | null;
}) {
  const now = useNow(5000);
  const byId = new Map((rows ?? []).map((r) => [r.id, r]));
  const sym = (c: SummaryCard) => byId.get(c.id)?.tokenSymbol ?? symbols[c.tokenId] ?? c.tokenId;
  return (
    <Tile index={index} label="Your cards" className={className}>
      <TileHead title="Your cards">{cards ? <Chip>{cards.filter((c) => c.status === "armed").length} on</Chip> : null}</TileHead>
      {cards === null ? (
        error ? (
          <PanelError className="mt-5">The cards could not load: {error}</PanelError>
        ) : (
          <Loading label="Loading cards" className="mt-6 flex flex-col gap-4">
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton width={32} height={32} radius="50%" />
                <Skeleton width="30%" height={12} radius={4} />
                <Skeleton className="ml-auto" width="40%" height={12} radius={4} />
              </div>
            ))}
          </Loading>
        )
      ) : cards.length === 0 ? (
        <Empty className="mt-5">No cards yet. Arm a habit and the agent starts checking it every 5 s.</Empty>
      ) : (
        <>
          {/* Desktop and tablet: a table. */}
          <div className="mt-5 hidden md:block">
            <table className="w-full table-fixed border-collapse text-left text-[14px]">
              <colgroup>
                <col className="w-[30%]" />
                <col className="w-[11%]" />
                <col className="w-[15%]" />
                <col className="w-[11%]" />
                <col className="w-[22%]" />
                <col className="w-[11%]" />
              </colgroup>
              <thead>
                <tr className="text-[13px] text-sub">
                  <th className="pb-3 font-normal">Card</th>
                  <th className="pb-3 font-normal">Status</th>
                  <th className="pb-3 font-normal">Last check</th>
                  <th className="pb-3 font-normal">Last trigger</th>
                  <th className="pb-3 font-normal">Last decision</th>
                  <th className="pb-3 text-right font-normal">Cooldown</th>
                </tr>
              </thead>
              <tbody>
                {cards.map((c) => {
                  const row = byId.get(c.id);
                  return (
                    <tr key={c.id} className="border-t border-line align-middle">
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          <TokenLogo symbol={sym(c)} tokenId={c.tokenId} size={32} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink" title={row?.sentence}>
                              {row?.sentence ?? `${sym(c)} card`}
                            </p>
                            <p className="font-mono text-[12px] text-sub" title={c.id}>
                              {sym(c)} · {c.id.slice(0, 8)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 pr-3">
                        <SmallChip tone={c.status === "armed" ? "on" : "plain"}>{STATUS[c.status] ?? c.status}</SmallChip>
                      </td>
                      <td className="py-3.5 pr-3">
                        <div className="flex flex-col items-start gap-1">
                          {c.lastOutcome ? <SmallChip tone={c.lastOutcome === "trigger" ? "on" : "plain"}>{OUTCOME_LABEL[c.lastOutcome]}</SmallChip> : null}
                          <span className="text-[12px] text-sub tabular-nums">{c.lastEvalAt ? ago(c.lastEvalAt, now) : "Not checked yet"}</span>
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 text-ink tabular-nums">{c.lastTriggerAt ? ago(c.lastTriggerAt, now) : <span className="text-sub">Never</span>}</td>
                      <td className="py-3.5 pr-3">
                        {c.lastDecision ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <VerdictChip verdict={c.lastDecision.verdict} />
                            <span className="text-[12px] text-sub">
                              {ruleLabel(c.lastDecision.rule) ? `${ruleLabel(c.lastDecision.rule)} · ` : ""}
                              {ago(c.lastDecision.at, now)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-sub">None yet</span>
                        )}
                      </td>
                      <td className={cx("py-3.5 text-right tabular-nums", c.cooldownLeftMin > 0 ? "text-ink" : "text-sub")}>
                        {c.cooldownLeftMin > 0 ? minutes(Math.ceil(c.cooldownLeftMin)) : "Ready"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Phone: one block per card. */}
          <ul className="mt-5 flex flex-col md:hidden">
            {cards.map((c) => {
              const row = byId.get(c.id);
              return (
                <li key={c.id} className="border-t border-line py-4 first:border-t-0 first:pt-0">
                  <div className="flex items-center gap-3">
                    <TokenLogo symbol={sym(c)} tokenId={c.tokenId} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[15px] leading-5 font-medium text-ink">{row?.sentence ?? `${sym(c)} card`}</p>
                      <p className="font-mono text-[12px] text-sub">{c.id.slice(0, 8)}</p>
                    </div>
                    <SmallChip tone={c.status === "armed" ? "on" : "plain"}>{STATUS[c.status] ?? c.status}</SmallChip>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
                    <div>
                      <dt className="text-sub">Last check</dt>
                      <dd className="mt-0.5 text-ink">
                        {c.lastOutcome ? OUTCOME_LABEL[c.lastOutcome] : "–"} · {c.lastEvalAt ? ago(c.lastEvalAt, now) : "never"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-sub">Last trigger</dt>
                      <dd className="mt-0.5 text-ink">{c.lastTriggerAt ? ago(c.lastTriggerAt, now) : "Never"}</dd>
                    </div>
                    <div>
                      <dt className="text-sub">Last decision</dt>
                      <dd className="mt-1">{c.lastDecision ? <VerdictChip verdict={c.lastDecision.verdict} /> : <span className="text-ink">None yet</span>}</dd>
                    </div>
                    <div>
                      <dt className="text-sub">Cooldown</dt>
                      <dd className="mt-0.5 text-ink">{c.cooldownLeftMin > 0 ? minutes(Math.ceil(c.cooldownLeftMin)) : "Ready"}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Tile>
  );
}
