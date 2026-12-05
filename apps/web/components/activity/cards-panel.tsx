"use client";

import { SkeletonRow } from "@/components/skeleton";
import { cx } from "@/lib/cx";
import { NumberMorph } from "./number-morph";
import { Panel, PanelEmpty } from "./panel";
import { agoText, count } from "./scale";
import { RANGES, RULE_COUNTS, type ActivityCard, type Range } from "./types";

const STATUS: Record<string, string> = { armed: "Armed", paused: "Paused", pending_allow: "Waiting for your signature" };

const refusals = (c: ActivityCard) =>
  Object.entries(c.refusedByRule)
    .sort((a, b) => b[1] - a[1])
    .map(([rule, n]) => `${n} ${RULE_COUNTS[rule] ?? rule}`)
    .join(", ");

export function CardsPanel({
  data,
  range,
  now,
  order,
  className,
}: {
  data: ActivityCard[] | null;
  range: Range;
  now: number;
  order: number;
  className?: string;
}) {
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const cols = [
    { id: "fires", label: "Fired", get: (c: ActivityCard) => c.metrics.fires },
    { id: "trades", label: "Traded", get: (c: ActivityCard) => c.trades },
    { id: "asked", label: "Asked you", get: (c: ActivityCard) => c.metrics.asked },
    { id: "refused", label: "Refused", get: (c: ActivityCard) => c.metrics.refused },
  ];

  return (
    <Panel id="cards" title="Your cards" aside={<span className="text-[13px] text-grey">{spoken[0]!.toUpperCase() + spoken.slice(1)}</span>} order={order} className={className}>
      {!data ? (
        <div className="mt-2">
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : data.length === 0 ? (
        <PanelEmpty className="min-h-[120px]" title="No armed or paused cards." />
      ) : (
        <ul className="mt-1 flex flex-col divide-y divide-hair">
          {data.map((c) => (
            <li key={c.id} className="py-3">
              <CardName card={c} />
              <dl className="mt-2 grid grid-cols-4 gap-2">
                {cols.map((col) => (
                  <div key={col.id} className="flex flex-col">
                    <dt className="order-2 text-[12px] leading-4 text-grey">{col.label}</dt>
                    <dd className="order-1 text-[17px] leading-6 font-medium text-ink tabular-nums">
                      <NumberMorph value={count(col.get(c))} />
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-1.5 text-[12px] leading-4 text-grey">
                {c.metrics.lastFiredAt ? `Last fired ${agoText(now - Date.parse(c.metrics.lastFiredAt))}` : "Never fired"}
                {c.metrics.refused > 0 ? ` · Refused: ${refusals(c)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CardName({ card }: { card: ActivityCard }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <p className="min-w-0 flex-1 text-[14px] leading-[19px] tracking-[-0.005em] text-pretty text-text2">{card.sentence}</p>
      <span className={cx("flex-none text-[12px] leading-[19px]", card.status === "armed" ? "text-sub" : "text-grey")}>
        {STATUS[card.status] ?? card.status}
      </span>
    </div>
  );
}
