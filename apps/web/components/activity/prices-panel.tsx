"use client";

import { Skeleton } from "@/components/skeleton";
import { TimeChart, type Geometry } from "./chart";
import { verdictColor } from "./decisions-panel";
import { NumberMorph } from "./number-morph";
import { Panel, PanelEmpty } from "./panel";
import { count, price, spanTicks, valueAt } from "./scale";
import { RANGES, VERDICTS, type Frame, type PriceSeries, type Range } from "./types";

export function PricesPanel({
  data,
  frame,
  range,
  order,
  className,
}: {
  data: PriceSeries[] | null;
  frame: Frame | null;
  range: Range;
  order: number;
  className?: string;
}) {
  return (
    <Panel
      id="prices"
      title="Prices and fires"
      hint="Price in HBAR for each armed card's token. Dots mark when the card fired."
      aside={
        data?.length ? (
          <ul className="hidden gap-3 sm:flex" aria-label="Dot colours">
            {VERDICTS.map((v) => (
              <li key={v.id} className="flex items-center gap-1.5 text-[12px] text-sub">
                <span aria-hidden="true" className="size-2 rounded-full" style={{ background: verdictColor(v.id) }} />
                {v.label}
              </li>
            ))}
          </ul>
        ) : null
      }
      order={order}
      className={className}
    >
      {!data || !frame ? (
        <Skeleton className="mt-5 h-[196px] w-full" radius={8} />
      ) : data.length === 0 ? (
        <PanelEmpty
          className="min-h-[196px]"
          title="No armed cards."
          hint="Arm a habit card and its token's price shows here, with a dot each time the card fires."
        />
      ) : (
        <div className="mt-2 flex flex-col divide-y divide-hair">
          {data.map((s) => (
            <TokenChart key={s.tokenId} series={s} frame={frame} range={range} />
          ))}
        </div>
      )}
    </Panel>
  );
}

function TokenChart({ series, frame, range }: { series: PriceSeries; frame: Frame; range: Range }) {
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const pts = series.points.map((p) => ({ t: Date.parse(p.at), v: p.price }));
  const values = pts.map((p) => p.v);
  const lastPrice = values[values.length - 1];
  const ticks = values.length ? spanTicks(Math.min(...values), Math.max(...values), 3) : [0, 1];
  const fires = series.fires.map((f) => ({ ...f, t: Date.parse(f.at) }));

  const path = (g: Geometry) => pts.map((p, i) => `${i ? "L" : "M"}${g.xt(p.t).toFixed(1)},${g.y(p.v).toFixed(1)}`).join("");

  return (
    <div className="py-4 first:pt-3 last:pb-0">
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-[15px] font-medium text-ink">{series.symbol}</span>
        <span className="font-mono text-[12px] text-grey">{series.tokenId}</span>
        <span className="ml-auto text-[15px] text-ink tabular-nums">
          {lastPrice !== undefined ? (
            <>
              <NumberMorph value={price(lastPrice)} /> <span className="text-[13px] text-sub">HBAR</span>
            </>
          ) : null}
        </span>
      </div>
      {pts.length === 0 ? (
        <PanelEmpty className="min-h-[150px]" title={`No ${series.symbol} prices in ${spoken}.`} hint="The agent records a price on every check while the card is armed." />
      ) : (
        <TimeChart
          frame={frame}
          range={range}
          height={168}
          yTicks={ticks}
          yFormat={price}
          label={`${series.symbol} price in HBAR over ${spoken}, with ${count(fires.length)} fires marked`}
          tip={(i) => {
            const t = frame.from + (i + 0.5) * frame.bucketMs;
            const v = valueAt(pts, t);
            const inBucket = fires.filter((f) => f.t >= frame.from + i * frame.bucketMs && f.t < frame.from + (i + 1) * frame.bucketMs);
            if (v === null && inBucket.length === 0) return null;
            return {
              title: "",
              rows: [
                ...(v !== null ? [{ key: "var(--viz-line)", label: "HBAR", value: price(v) }] : []),
                ...VERDICTS.filter((vd) => inBucket.some((f) => f.verdict === vd.id)).map((vd) => ({
                  key: verdictColor(vd.id),
                  label: inBucket.filter((f) => f.verdict === vd.id).length === 1 ? `fire, ${vd.word}` : `fires, ${vd.word}`,
                  value: count(inBucket.filter((f) => f.verdict === vd.id).length),
                })),
              ],
            };
          }}
        >
          {(g) => (
            <>
              <path d={path(g)} fill="none" stroke="var(--viz-line)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {pts.length === 1 ? <circle cx={g.xt(pts[0]!.t)} cy={g.y(pts[0]!.v)} r={3} fill="var(--viz-line)" /> : null}
              {fires.map((f, k) => {
                const v = valueAt(pts, f.t);
                return (
                  <circle
                    key={k}
                    cx={g.xt(f.t)}
                    cy={v === null ? g.height - g.bottom - 6 : g.y(v)}
                    r={4.5}
                    fill={verdictColor(f.verdict)}
                    stroke="var(--tray)"
                    strokeWidth={2}
                  />
                );
              })}
            </>
          )}
        </TimeChart>
      )}
    </div>
  );
}
