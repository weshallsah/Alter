"use client";

import { Tile } from "@/components/dashboard/tile";
import { RollingNumber } from "@/components/rolling-number";
import { cx } from "@/lib/cx";

/** Matched, extra, missed: the replay's three counts, each a tile with its figure in serif. */
export function ReplayCounts({
  matched,
  extra,
  missed,
  realTrades,
  index = 0,
  className,
}: {
  matched: number;
  extra: number;
  missed: number;
  realTrades: number;
  index?: number;
  className?: string;
}) {
  const items = [
    { key: "matched", label: "Matched", value: matched, hint: "You bought then too", dot: "bg-purple" },
    { key: "extra", label: "Extra", value: extra, hint: "Only Alter would have bought", dot: "bg-pink" },
    { key: "missed", label: "Missed", value: missed, hint: `Of your ${realTrades} buys`, dot: "border-[1.5px] border-ink" },
  ];
  return (
    <div className={cx("grid grid-cols-3 gap-2 md:gap-4", className)} data-testid="replay-counts">
      {items.map((it, i) => (
        <Tile key={it.key} index={index + i} label={it.label} className="flex flex-col !px-5 md:!px-7">
          <dl className="flex flex-col" data-count={it.key} data-value={it.value}>
            <dt className="order-1 flex items-center gap-2 text-[15px] leading-5 font-medium text-ink md:text-[17px]">
              <span aria-hidden="true" className={cx("size-2.5 flex-none rounded-full", it.dot)} />
              {it.label}
            </dt>
            <dd className="money order-2 mt-4 text-[40px] leading-[44px] text-ink md:text-[56px] md:leading-[62px]">
              <RollingNumber value={it.value} />
            </dd>
            <dd className="order-3 mt-1 text-[13px] leading-[18px] text-sub">{it.hint}</dd>
          </dl>
        </Tile>
      ))}
    </div>
  );
}
