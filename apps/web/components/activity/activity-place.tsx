"use client";

import { MotionConfig } from "motion/react";
import { useEffect, useState } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { PlaceState } from "@/components/place";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import type { DecisionRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { CardsPanel } from "./cards-panel";
import { DecisionsPanel } from "./decisions-panel";
import { everyText, HeartbeatLine, HeartbeatPanel } from "./heartbeat-panel";
import { HoverProvider } from "./hover";
import { LogPanel } from "./log-panel";
import { NetworkPanel } from "./network-panel";
import { Panel, PanelEmpty } from "./panel";
import { PricesPanel } from "./prices-panel";
import { RangeSwitch } from "./range-switch";
import { agoText } from "./scale";
import { SpendPanel } from "./spend-panel";
import { useLive, useNow } from "./use-live";
import type { ActivityResponse, Frame, NetworkResponse, Range } from "./types";

const ACTIVITY_MS = 4000;
const NETWORK_MS = 6000;
const LOG_MS = 3000;
const RANGE_KEY = "alter.activity.range";

function useRange(): [Range, (r: Range) => void] {
  const [range, setRange] = useState<Range>("1h");
  useEffect(() => {
    const saved = localStorage.getItem(RANGE_KEY);
    if (saved === "1h" || saved === "24h" || saved === "7d") setRange(saved);
  }, []);
  return [
    range,
    (r) => {
      setRange(r);
      localStorage.setItem(RANGE_KEY, r);
    },
  ];
}

/** The monitor. Simple: the pulse, spend, the plain log, decisions and your cards. Advanced adds the range, prices, timings and network totals. */
export function ActivityPlace() {
  const wallet = useWallet();
  const signedIn = Boolean(wallet.me);
  const advanced = useAdvanced();
  const [saved, setRange] = useRange();
  const range: Range = advanced ? saved : "1h";
  const now = useNow();

  const activity = useLive<ActivityResponse>(`/activity?range=${range}`, ACTIVITY_MS, signedIn);
  const network = useLive<NetworkResponse>(`/network?range=${range}`, NETWORK_MS);
  const log = useLive<{ decisions: DecisionRow[] }>("/decisions?limit=100", LOG_MS, signedIn);

  const a = signedIn ? activity.data : null;
  const n = network.data;
  const frame: Frame | null = a ? { from: Date.parse(a.from), bucketMs: a.bucketMs, n: a.decisions.length } : null;
  // While a new range loads, the old one stays in place, dimmed, instead of flashing a skeleton.
  const stale = (a && a.range !== range) || (n && n.range !== range);
  const updated = activity.path && a ? Date.parse(a.to) : n ? Date.parse(n.to) : null;

  const lastTickAt = a ? a.heartbeat.lastTickAt : n ? n.lastTickAt : undefined;
  const every = a
    ? everyText(
        a.heartbeat.ticks.reduce((k, t) => k + t.count, 0),
        Date.parse(a.to) - Date.parse(a.from),
      )
    : n && n.ticksPerMin > 0
      ? everyText(60, 60_000 * (60 / n.ticksPerMin))
      : null;

  if (wallet.checked && !signedIn && !advanced) {
    return (
      <div data-wide className="flex flex-col gap-10">
        <HeartbeatLine lastTickAt={n ? n.lastTickAt : undefined} every={every} now={now} />
        <PlaceState art="seismograph" artWidth={150} title="Connect your wallet to see what your agent did." action={<ConnectTray />} />
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <HoverProvider>
        <div data-wide className="flex flex-col gap-6">
          <div className="flex min-h-[34px] flex-wrap items-center gap-x-5 gap-y-2">
            <HeartbeatLine lastTickAt={lastTickAt} every={every} now={now} />
            {advanced ? (
              <>
                <RangeSwitch value={saved} onChange={setRange} />
                <p className="text-[13px] text-grey" aria-live="off">
                  {updated ? `Updated ${agoText(now - updated)}` : ""}
                </p>
              </>
            ) : null}
            {activity.error && signedIn && a ? (
              <p className="text-[13px] text-[var(--refuse)]" role="status">
                Couldn&apos;t refresh just now. Showing the last answer.
              </p>
            ) : null}
          </div>

          <div className={cx("grid grid-cols-1 gap-x-12 gap-y-10 transition-opacity duration-200 xl:grid-cols-12", stale && "opacity-55")}>
            {!wallet.checked ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <div className="min-h-[170px]" />
              </Panel>
            ) : !signedIn ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <PanelEmpty className="min-h-[170px]" title="Connect your wallet to see your agent." />
                <div className="flex justify-center pb-4">
                  <ConnectTray />
                </div>
              </Panel>
            ) : activity.error && !a ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <PanelEmpty className="min-h-[170px]" title="Couldn't load your activity." hint={activity.error} />
              </Panel>
            ) : (
              <>
                <SpendPanel data={a?.spend ?? null} frame={frame} range={range} now={now} order={1} className="xl:col-span-4 xl:col-start-9" />
                <LogPanel
                  data={log.data?.decisions ?? null}
                  error={log.error}
                  cards={a?.cards ?? []}
                  now={now}
                  order={0}
                  className="max-h-[640px] xl:col-span-8 xl:col-start-1 xl:row-span-3 xl:row-start-1 xl:h-0 xl:max-h-none xl:min-h-full"
                />
                <DecisionsPanel data={a?.decisions ?? null} frame={frame} range={range} height={150} order={2} className="xl:col-span-4 xl:col-start-9" />
                <CardsPanel data={a?.cards ?? null} range={range} now={now} order={3} className="xl:col-span-4 xl:col-start-9" />
                {advanced ? <PricesPanel data={a?.prices ?? null} frame={frame} range={range} order={4} className="xl:col-span-8" /> : null}
                {advanced ? <HeartbeatPanel data={a?.heartbeat ?? null} frame={frame} range={range} now={now} order={5} className="xl:col-span-4" /> : null}
              </>
            )}
            {advanced ? <NetworkPanel data={n} range={range} now={now} order={6} className="xl:col-span-12" /> : null}
          </div>
        </div>
      </HoverProvider>
    </MotionConfig>
  );
}
