"use client";

import { MotionConfig } from "motion/react";
import { useEffect, useState } from "react";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import type { DecisionRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { CardsPanel } from "./cards-panel";
import { DecisionsPanel } from "./decisions-panel";
import { HeartbeatPanel } from "./heartbeat-panel";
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
  const [range, setRange] = useState<Range>("24h");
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

/** The monitor: every panel reads the same range and shares one crosshair. */
export function ActivityPlace() {
  const wallet = useWallet();
  const signedIn = Boolean(wallet.me);
  const [range, setRange] = useRange();
  const advanced = useAdvanced();
  const now = useNow();

  const activity = useLive<ActivityResponse>(`/activity?range=${range}`, ACTIVITY_MS, signedIn);
  const network = useLive<NetworkResponse>(`/network?range=${range}`, NETWORK_MS);
  const log = useLive<{ decisions: DecisionRow[] }>("/decisions?limit=100", LOG_MS, signedIn);

  const a = signedIn ? activity.data : null;
  const frame: Frame | null = a ? { from: Date.parse(a.from), bucketMs: a.bucketMs, n: a.decisions.length } : null;
  // While a new range loads, the old one stays in place, dimmed, instead of flashing a skeleton.
  const stale = (a && a.range !== range) || (network.data && network.data.range !== range);
  const updated = activity.path && a ? Date.parse(a.to) : network.data ? Date.parse(network.data.to) : null;

  return (
    <MotionConfig reducedMotion="user">
      <HoverProvider>
        <div data-wide className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <RangeSwitch value={range} onChange={setRange} />
            <p className="text-[13px] text-grey" aria-live="off">
              {updated ? `Updated ${agoText(now - updated)}` : ""}
            </p>
            {activity.error && signedIn && a ? (
              <p className="text-[13px] text-[var(--refuse)]" role="status">
                Couldn&apos;t refresh just now. Showing the last answer.
              </p>
            ) : null}
          </div>

          <div className={cx("grid grid-cols-1 gap-4 transition-opacity duration-200 xl:grid-cols-12", stale && "opacity-55")}>
            {!wallet.checked ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <div className="min-h-[170px]" />
              </Panel>
            ) : !signedIn ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <PanelEmpty
                  className="min-h-[170px]"
                  title="Connect your wallet to see your agent."
                  hint="Its heartbeat, decisions, spend and log show here once you sign in. Totals for everyone are below."
                />
              </Panel>
            ) : activity.error && !a ? (
              <Panel id="you" title="Your agent" order={0} className="xl:col-span-12">
                <PanelEmpty className="min-h-[170px]" title="Couldn't load your activity." hint={activity.error} />
              </Panel>
            ) : (
              <>
                <HeartbeatPanel data={a?.heartbeat ?? null} frame={frame} range={range} now={now} order={0} className="xl:col-span-4" />
                <SpendPanel data={a?.spend ?? null} frame={frame} range={range} now={now} order={1} className="xl:col-span-4" />

                <DecisionsPanel data={a?.decisions ?? null} frame={frame} range={range} order={3} className="xl:col-span-8" />
                {advanced ? <PricesPanel data={a?.prices ?? null} frame={frame} range={range} order={4} className="xl:col-span-8" /> : null}
                <LogPanel
                  data={log.data?.decisions ?? null}
                  error={log.error}
                  cards={a?.cards ?? []}
                  now={now}
                  order={2}
                  className={cx("max-h-[640px] xl:col-span-4 xl:col-start-9 xl:row-start-1 xl:h-0 xl:max-h-none xl:min-h-full", advanced ? "xl:row-span-3" : "xl:row-span-2")}
                />
                {advanced ? <CardsPanel data={a?.cards ?? null} range={range} now={now} order={5} className="xl:col-span-12" /> : null}
              </>
            )}
            <NetworkPanel data={network.data} range={range} now={now} order={6} className="xl:col-span-12" />
          </div>
        </div>
      </HoverProvider>
    </MotionConfig>
  );
}

