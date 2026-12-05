"use client";

import { SkeletonRow } from "@/components/skeleton";
import { cx } from "@/lib/cx";
import { NumberMorph } from "./number-morph";
import { Panel, PanelEmpty } from "./panel";
import { agoText, count } from "./scale";
import { RANGES, RULES, type ActivityCard, type Range } from "./types";

const STATUS: Record<string, string> = { armed: "Armed", paused: "Paused", pending_allow: "Waiting for your signature" };

const refusals = (c: ActivityCard) =>
  Object.entries(c.refusedByRule)
    .sort((a, b) => b[1] - a[1])
    .map(([rule, n]) => `${RULES[rule] ?? rule} ${n}`)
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
    <Panel id="cards" title="Your cards" hint={`Counts over ${spoken}.`} order={order} className={className}>
      {!data ? (
        <div className="mt-3">
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : data.length === 0 ? (
        <PanelEmpty className="min-h-[120px]" title="No armed or paused cards." hint="Cards you arm in Habits are counted here." />
      ) : (
        <>
          <table className="mt-3 hidden w-full border-collapse text-left md:table">
            <thead>
              <tr className="border-b border-hair text-[12px] text-grey">
                <th scope="col" className="py-2 pr-4 font-normal">
                  Card
                </th>
                {cols.map((c) => (
                  <th key={c.id} scope="col" className="w-[84px] py-2 pr-4 text-right font-normal">
                    {c.label}
                  </th>
                ))}
                <th scope="col" className="w-[120px] py-2 text-right font-normal">
                  Last fired
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id} className="border-b border-hair last:border-0">
                  <td className="py-3 pr-4 align-top">
                    <CardName card={c} />
                    {c.metrics.refused > 0 ? <p className="mt-0.5 text-[12px] text-grey">Refused: {refusals(c)}</p> : null}
                  </td>
                  {cols.map((col) => (
                    <td key={col.id} className="py-3 pr-4 text-right align-top text-[15px] text-ink tabular-nums">
                      <NumberMorph value={count(col.get(c))} />
                    </td>
                  ))}
                  <td className="py-3 text-right align-top text-[13px] whitespace-nowrap text-sub">
                    {c.metrics.lastFiredAt ? agoText(now - Date.parse(c.metrics.lastFiredAt)) : "Never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="mt-2 flex flex-col divide-y divide-hair md:hidden">
            {data.map((c) => (
              <li key={c.id} className="py-3">
                <CardName card={c} />
                <dl className="mt-2 grid grid-cols-4 gap-2">
                  {cols.map((col) => (
                    <div key={col.id}>
                      <dt className="text-[12px] text-grey">{col.label}</dt>
                      <dd className="text-[15px] text-ink tabular-nums">
                        <NumberMorph value={count(col.get(c))} />
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-1.5 text-[12px] text-grey">
                  {c.metrics.lastFiredAt ? `Last fired ${agoText(now - Date.parse(c.metrics.lastFiredAt))}` : "Never fired"}
                  {c.metrics.refused > 0 ? ` · Refused: ${refusals(c)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </>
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
