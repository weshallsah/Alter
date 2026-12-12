"use client";

import { ArrowRight, ShieldCheck } from "@phosphor-icons/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useLive, useNow } from "@/components/activity/use-live";
import type { ActivityResponse } from "@/components/activity/types";
import { AccountChip } from "@/components/account-chip";
import { VaultSetupTray } from "@/components/arm/vault-setup-tray";
import { Avatar } from "@/components/avatar";
import { ConnectTray } from "@/components/connect-tray";
import { Illustration } from "@/components/illustration";
import { RollingNumber } from "@/components/rolling-number";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { shortAddress } from "@/lib/address";
import { useAdvanced } from "@/lib/advanced";
import { timeAgo, usePoll } from "@/lib/client";
import { cx } from "@/lib/cx";
import { useTokenPrices, type TokenPrice } from "@/lib/prices";
import { SAMPLE_ACCOUNT } from "@/lib/habits";
import type { CardRow, DecisionRow, SuggestionsResponse, VaultView } from "@/lib/types";
import { usdOf } from "@/lib/money";
import { useUsdRate } from "@/lib/usd";
import { ethBig, ethText } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import { AreaChart, MiniBars, StackedBars, Stripes } from "./charts";
import { Chip, Money, Tile, TileHead } from "./tile";
import { DecisionTradeRow, RowSkeleton, TokenMark } from "./rows";
import { DepositTray, RestoreAgentTray, RevokeTray, WithdrawTray } from "./vault-trays";
import { SuggestionsTile } from "./suggestions-tile";
import { TestStockTag } from "@/components/disclaimers";
import { ReferencePrice } from "@/components/reference-price";
import { CardsTile } from "./your-cards";

const HOUR = 3_600_000;

export function Dashboard() {
  const v = useVaultState();
  // Deploying the vault makes it appear while the setup tray is still on its deposit step: keep this page (and so the tray) until the tray closes.
  const [setupOpen, setSetupOpen] = useState(false);
  if (!v.checked) return <DashboardSkeleton />;
  if (!v.signedIn) return <SignedOut />;
  if (!v.hasVault || setupOpen) return <NoVault onSetupOpenChange={setSetupOpen} />;
  if (!v.view) {
    if (v.viewError) {
      return (
        <Grid>
          <Tile className="flex flex-col items-center py-12 text-center lg:col-span-3" label="Vault">
            <Illustration name="error" size={160} className="mb-6" />
            <h2 className="serif-title text-ink">Your vault could not be read just now.</h2>
            <p className="mt-3 text-[15px] text-sub">{v.viewError}</p>
          </Tile>
        </Grid>
      );
    }
    return <DashboardSkeleton />;
  }
  return <Body view={v.view} pending={v.pending?.length ?? 0} />;
}

function Grid({ children }: { children: ReactNode }) {
  return (
    <div data-wide className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
      {children}
    </div>
  );
}

/** A desktop column; on phone its tiles join one stack and take their place by `order`. */
function Column({ children }: { children: ReactNode }) {
  return <div className="contents lg:flex lg:flex-col lg:gap-4">{children}</div>;
}

interface Holding {
  tokenId: string;
  symbol: string;
  amount: number;
  /** ETH per whole token; null when no source could price it, undefined while loading. */
  price: number | null | undefined;
}

function Body({ view, pending }: { view: VaultView; pending: number }) {
  const rate = useUsdRate();
  const prices = useTokenPrices(view.tokens.map((t) => t.tokenId));
  const activity = useLive<ActivityResponse>("/activity?range=24h", 20_000);
  const decisions = useLive<{ decisions: DecisionRow[] }>("/decisions?limit=30", 8_000);
  const cards = usePoll<{ cards: CardRow[] }>("/cards", 15_000);
  const suggestions = usePoll<SuggestionsResponse>("/suggestions", 60_000);

  const holdings: Holding[] = view.tokens.map((t) => ({ ...t, price: priceOf(prices[t.tokenId]) }));
  const pricedEth = view.balanceEth + holdings.reduce((s, h) => s + (h.price ? h.amount * h.price : 0), 0);
  const unpriced = holdings.filter((h) => h.amount > 0 && h.price === null).map((h) => h.symbol);
  // Nothing priced but tokens held: say so, never a bare $0.
  const valueKnown = !(unpriced.length > 0 && pricedEth === 0);

  return (
    <Grid>
      <Column>
        <ValueTile index={0} view={view} holdings={holdings} totalEth={pricedEth} rate={rate} activity={activity.data} className="order-1" />
        <TradesTile index={3} decisions={decisions.data?.decisions ?? null} error={decisions.error} rate={rate} className="order-6" />
      </Column>
      <Column>
        <TodayTile index={1} view={view} rate={rate} activity={activity.data} className="order-4" />
        <CapTile index={4} view={view} rate={rate} className="order-5" />
        <DecisionsTile index={6} activity={activity.data} error={activity.error} className="order-7" />
      </Column>
      <Column>
        <WaitsTile index={2} pending={pending} view={view} lastTickAt={activity.data?.heartbeat.lastTickAt ?? null} className="order-2" />
        <VaultCardTile index={5} view={view} totalEth={pricedEth} known={valueKnown} unpriced={unpriced} rate={rate} className="order-3" />
        <SuggestionsTile index={7} data={suggestions.data} error={suggestions.error} refresh={suggestions.refresh} onAccepted={cards.refresh} className="order-8" />
        <CardsTile index={8} cards={cards.data?.cards ?? null} error={cards.error} refresh={cards.refresh} className="order-9" />
        <KeysTile index={9} view={view} className="order-10" />
      </Column>
    </Grid>
  );
}

const priceOf = (p: TokenPrice | undefined): number | null | undefined => (p === undefined ? undefined : p.priceEth);

/* ---------- Vault value ---------- */

function ValueTile({
  index,
  view,
  holdings,
  totalEth,
  rate,
  activity,
  className,
}: {
  index: number;
  view: VaultView;
  holdings: Holding[];
  totalEth: number;
  rate: number | null;
  activity: ActivityResponse | null;
  className?: string;
}) {
  const held = holdings.filter((h) => h.amount > 0);
  const loading = held.some((h) => h.price === undefined);
  const unpriced = held.filter((h) => h.price === null);
  const series = valueSeries(view, held, activity);
  const scale = rate ?? 1;
  // Spec C4: no profit or loss anywhere, so the chip counts what the vault holds instead.
  const tokens = held.length;

  return (
    <Tile index={index} label="Vault value" className={className}>
      <TileHead title="Vault value">
        <Chip>{tokens === 0 ? "ETH only" : tokens === 1 ? "1 stock" : `${tokens} stocks`}</Chip>
      </TileHead>
      <Money
        className="mt-5"
        size={56}
        hero={loading ? undefined : `${ethBig(totalEth)} ETH`}
        sub={unpriced.length ? undefined : "In all, stocks included"}
        usd={loading || (unpriced.length > 0 && totalEth === 0) ? null : usdOf(totalEth, rate)}
        eth={
          unpriced.length
            ? totalEth === 0
              ? `${unpriced.map((h) => h.symbol).join(", ")} price unavailable`
              : `${ethBig(totalEth)} ETH, without ${unpriced.map((h) => h.symbol).join(", ")} (price unavailable)`
            : `Worth ${ethBig(totalEth)} ETH in all, stocks included`
        }
      />
      <div className="mt-6">
        {series ? (
          <AreaChart values={series.values.map((x) => x * scale)} labels={series.labels} />
        ) : (
          <div className="relative">
            <AreaChart values={[totalEth, totalEth]} labels={hourLabels(Date.now() - 24 * HOUR, Date.now())} flat />
            <p className="absolute inset-x-0 top-[44px] text-center text-[13px] text-sub">No history yet</p>
          </div>
        )}
      </div>
      <ul className="mt-6 flex flex-col gap-4">
        <HoldingRow symbol="ETH" amount={view.balanceEth} valueUsd={usdOf(view.balanceEth, rate) ?? `${ethBig(view.balanceEth)} ETH`} />
        {holdings.map((h) => (
          <HoldingRow
            key={h.tokenId}
            symbol={h.symbol}
            tokenId={h.tokenId}
            amount={h.amount}
            valueUsd={h.price === undefined ? undefined : h.price === null ? null : (usdOf(h.amount * h.price, rate) ?? `${ethBig(h.amount * h.price)} ETH`)}
          />
        ))}
      </ul>
    </Tile>
  );
}

function HoldingRow({ symbol, tokenId, amount, valueUsd }: { symbol: string; tokenId?: string; amount: number; valueUsd: string | null | undefined }) {
  return (
    <li className="flex items-center gap-3">
      <TokenMark symbol={symbol} tokenId={tokenId} />
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-5 font-medium text-ink">
          {symbol}
          <TestStockTag symbol={symbol} className="text-[13px]" />
        </p>
        <p className="text-[13px] leading-[18px] text-sub tabular-nums">
          {ethBig(amount)} {symbol}
        </p>
        <ReferencePrice symbol={symbol} />
      </div>
      <p className={cx("text-right text-[16px] leading-5 font-medium tabular-nums", valueUsd ? "text-ink" : "text-sub")}>
        {valueUsd === undefined ? <Skeleton width={56} height={12} radius={4} /> : (valueUsd ?? "No pool price")}
      </p>
    </li>
  );
}

/** The vault's worth over the last 24 hours at today's holdings, from the pool prices Activity records. */
function valueSeries(view: VaultView, held: Holding[], activity: ActivityResponse | null): { values: number[]; labels: string[] } | null {
  if (!activity || held.length === 0 || held.some((h) => !h.price)) return null;
  const series = held.map((h) => activity.prices.find((p) => p.tokenId === h.tokenId)?.points ?? []);
  if (series.some((pts) => pts.length < 2)) return null;
  const from = Date.parse(activity.from);
  const to = Date.parse(activity.to);
  const N = 48;
  const at = (pts: { at: string; price: number }[], t: number) => {
    let p = pts[0]!.price;
    for (const x of pts) {
      if (Date.parse(x.at) > t) break;
      p = x.price;
    }
    return p;
  };
  const values = Array.from({ length: N }, (_, i) => {
    const t = from + ((to - from) * i) / (N - 1);
    return view.balanceEth + held.reduce((s, h, k) => s + h.amount * at(series[k]!, t), 0);
  });
  return { values, labels: hourLabels(from, to) };
}

function hourLabels(from: number, to: number, n = 5): string[] {
  return Array.from({ length: n }, (_, i) => clock(Math.round((from + ((to - from) * i) / (n - 1)) / HOUR) * HOUR));
}

const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/* ---------- Today and the daily cap ---------- */

function TodayTile({ index, view, rate, activity, className }: { index: number; view: VaultView; rate: number | null; activity: ActivityResponse | null; className?: string }) {
  const used = view.dailyCap > 0 ? view.spentToday / view.dailyCap : 0;
  const bars = hourlySpend(activity);
  return (
    <Tile index={index} label="Today" className={className}>
      <TileHead title="Today">
        <Chip>{Math.round(used * 100)}% of cap</Chip>
      </TileHead>
      <Money className="mt-5" usd={usdOf(view.spentToday, rate)} hero={`${ethText(view.spentToday)} ETH`} sub={`spent of ${ethText(view.dailyCap)} ETH today`} eth={`${ethText(view.spentToday)} of ${ethText(view.dailyCap)} ETH spent`} />
      <div className="mt-6">{bars ? <MiniBars values={bars.values} labels={bars.labels} /> : <MiniBars values={Array(12).fill(0)} labels={["12 hours ago", "Now"]} />}</div>
    </Tile>
  );
}

/** Spend per hour over the last 12 hours, from Activity's 24-hour spend series. */
function hourlySpend(activity: ActivityResponse | null): { values: number[]; labels: [string, string] } | null {
  if (!activity) return null;
  const now = Date.parse(activity.to);
  const start = Math.floor(now / HOUR) * HOUR - 11 * HOUR;
  const values = Array<number>(12).fill(0);
  for (const p of activity.spend.series) {
    const i = Math.floor((Date.parse(p.at) - start) / HOUR);
    if (i >= 0 && i < 12) values[i]! += p.eth;
  }
  return { values, labels: [clock(start), "Now"] };
}

function CapTile({ index, view, rate, className }: { index: number; view: VaultView; rate: number | null; className?: string }) {
  const used = view.dailyCap > 0 ? Math.min(1, view.spentToday / view.dailyCap) : 0;
  return (
    <Tile index={index} label="Daily cap" className={className}>
      <TileHead title="Daily cap">
        <Chip>{Math.round(used * 100)}% used</Chip>
      </TileHead>
      <Money className="mt-5" usd={usdOf(view.dailyCap, rate)} hero={`${ethText(view.dailyCap)} ETH`} sub={`a day · ${ethText(view.remainingToday)} left`} eth={`${ethText(view.dailyCap)} ETH a day · ${ethText(view.remainingToday)} left`} />
      <div className="mt-6" role="meter" aria-label="Spent today against the daily cap" aria-valuemin={0} aria-valuemax={view.dailyCap} aria-valuenow={view.spentToday}>
        <Stripes value={used} />
      </div>
      <p className="mt-3 text-[13px] leading-[18px] text-sub">Resets at midnight UTC · up to {ethText(view.perTradeLimit)} ETH a trade</p>
    </Tile>
  );
}

/* ---------- Waits for you ---------- */

function Circles() {
  return (
    <svg aria-hidden="true" viewBox="0 0 300 200" preserveAspectRatio="xMaxYMax slice" className="pointer-events-none absolute inset-0 size-full">
      <circle cx="270" cy="10" r="90" fill="#ffffff" fillOpacity="0.32" />
      <circle cx="310" cy="150" r="80" fill="#ffffff" fillOpacity="0.24" />
      <circle cx="200" cy="215" r="60" fill="#ffffff" fillOpacity="0.2" />
    </svg>
  );
}

function WaitsTile({ index, pending, view, lastTickAt, className }: { index: number; pending: number; view: VaultView; lastTickAt: string | null; className?: string }) {
  const now = useNow(5000);
  return (
    <Tile index={index} label={pending ? "Waits for you" : "Alter is watching"} className={cx("overflow-hidden !bg-pink-tile text-on-pastel", className)}>
      <Circles />
      <Illustration name={pending ? "ask" : "watching"} size={96} className="absolute top-4 right-4 md:top-5 md:right-5" />
      <div className="relative">
        {pending ? (
          <>
            <h2 className="serif-title pr-24">Waits for you</h2>
            <p className="mt-2 max-w-[300px] pr-24 text-[15px] leading-[1.4] sm:pr-0 lg:pr-20 xl:pr-0">
              {pending === 1 ? "One trade is" : `${pending} trades are`} over your per-trade limit. Alter asked first; it needs your signature.
            </p>
            <Link href="/approvals" className="pill pill-ink mt-6 w-full">
              Review
            </Link>
          </>
        ) : (
          <>
            <h2 className="serif-title pr-24">{view.paused ? "Alter is paused" : view.agent ? "Alter is watching" : "Alter has no key"}</h2>
            <p className="mt-2 max-w-[300px] pr-24 text-[15px] leading-[1.4] sm:pr-0 lg:pr-20 xl:pr-0">
              {view.paused
                ? "Nothing trades from your vault until you resume."
                : view.agent
                  ? "Nothing waits for you. Trades over your per-trade limit will show up here."
                  : "You took the agent's key. Hand it back below to let Alter trade again."}
            </p>
            <p className="mt-5 text-[13px] leading-[18px] opacity-70">{lastTickAt ? `Last check ${timeAgo(lastTickAt, now)}` : "No check yet"}</p>
          </>
        )}
      </div>
    </Tile>
  );
}

/* ---------- The vault card ---------- */

function VaultCardTile({
  index,
  view,
  totalEth,
  known,
  unpriced,
  rate,
  className,
}: {
  index: number;
  view: VaultView;
  totalEth: number;
  known: boolean;
  unpriced: string[];
  rate: number | null;
  className?: string;
}) {
  return (
    <Tile index={index} label="Your vault" className={className}>
      <TileHead title="Your vault">
        <Link href="/charter" className="more text-[15px]">
          Limits <ArrowRight size={14} weight="bold" aria-hidden="true" />
        </Link>
      </TileHead>
      <VaultCard className="mt-8">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[15px] leading-5 font-medium">Your vault</p>
            <a href={view.url} target="_blank" rel="noreferrer" className="text-[13px] leading-[18px] tabular-nums opacity-70 hover:underline">
              {shortAddress(view.vaultId)}
            </a>
          </div>
          <img src="/tokens/eth.svg" alt="ETH" width={28} height={28} className="size-7" />
        </div>
        <div className="flex items-end justify-between">
          <div>
            <p className="money text-[40px] leading-[44px]">
              <RollingNumber value={(known && usdOf(totalEth, rate)) || `${ethBig(totalEth)} ETH`} />
            </p>
            <p className="text-[13px] leading-[18px] tabular-nums opacity-70">
              {known
                ? totalEth - view.balanceEth > 0.00005
                  ? `${ethBig(view.balanceEth)} ETH + stocks worth ${ethBig(totalEth - view.balanceEth)} ETH${unpriced.length ? `, without ${unpriced.join(", ")}` : ""}`
                  : `${ethBig(view.balanceEth)} ETH${unpriced.length ? `, without ${unpriced.join(", ")}` : ""}`
                : `${ethBig(view.balanceEth)} ETH · ${unpriced.join(", ")} price unavailable`}
            </p>
          </div>
          <ShieldCheck size={24} aria-hidden="true" />
        </div>
      </VaultCard>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <DepositTray view={view} />
        <WithdrawTray view={view} />
      </div>
    </Tile>
  );
}

/** A purple card with soft circles; cyan, lime and pink card edges peek out above it. */
function VaultCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("relative", className)}>
      <span aria-hidden="true" className="absolute inset-x-9 -top-[27px] h-12 rounded-[20px] bg-cyan" />
      <span aria-hidden="true" className="absolute inset-x-6 -top-[18px] h-12 rounded-[20px] bg-lime" />
      <span aria-hidden="true" className="absolute inset-x-3 -top-[9px] h-12 rounded-[22px] bg-pink" />
      <div className="relative flex h-[208px] flex-col justify-between overflow-hidden rounded-[24px] bg-purple p-6 text-on-pastel">
        <svg aria-hidden="true" viewBox="0 0 300 200" preserveAspectRatio="xMaxYMid slice" className="pointer-events-none absolute inset-0 size-full">
          <circle cx="250" cy="40" r="80" fill="#ffffff" fillOpacity="0.16" />
          <circle cx="300" cy="170" r="90" fill="#ffffff" fillOpacity="0.12" />
        </svg>
        <div className="relative flex h-full flex-col justify-between">{children}</div>
      </div>
    </div>
  );
}

/* ---------- Recent trades ---------- */

function TradesTile({
  index,
  decisions,
  error,
  rate,
  className,
}: {
  index: number;
  decisions: DecisionRow[] | null;
  error: string | null;
  rate: number | null;
  className?: string;
}) {
  const rows = decisions?.slice(0, 6) ?? null;
  return (
    <Tile index={index} label="Recent trades" className={className}>
      <TileHead title="Recent trades" serif>
        <Link href="/activity" className="more mt-1.5 text-[15px]">
          View all
        </Link>
      </TileHead>
      {rows === null ? (
        error ? (
          <p className="mt-6 text-[15px] text-sub">{error}</p>
        ) : (
          <Loading label="Loading trades" className="mt-6 flex flex-col gap-5">
            {[0, 1, 2, 3].map((i) => (
              <RowSkeleton key={i} />
            ))}
          </Loading>
        )
      ) : rows.length === 0 ? (
        <p className="mt-6 text-[15px] leading-[1.4] text-sub">No trades yet. When a card fires, what Alter did shows up here.</p>
      ) : (
        <ul className="mt-6 flex flex-col gap-5">
          {rows.map((d) => (
            <li key={d.id}>
              <DecisionTradeRow d={d} rate={rate} />
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

/* ---------- Decisions ---------- */

const VERDICT_KEYS = [
  { id: "allow", label: "Allowed", color: "var(--allow)" },
  { id: "ask", label: "Asked", color: "var(--ask)" },
  { id: "refuse", label: "Refused", color: "var(--refuse)" },
] as const;

function DecisionsTile({ index, activity, error, className }: { index: number; activity: ActivityResponse | null; error: string | null; className?: string }) {
  const hourly = activity ? hourlyDecisions(activity) : null;
  const total = activity ? activity.decisions.reduce((s, b) => s + b.allow + b.ask + b.refuse, 0) : 0;
  return (
    <Tile index={index} label="Decisions" className={className}>
      <TileHead title="Decisions">{activity ? <Chip>{total} in 24h</Chip> : null}</TileHead>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {VERDICT_KEYS.map((k) => (
          <li key={k.id} className="flex items-center gap-1.5 text-[13px] text-sub">
            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: k.color }} />
            {k.label}
          </li>
        ))}
      </ul>
      <div className="mt-6">
        {hourly ? (
          <StackedBars stacks={hourly} />
        ) : error ? (
          <p className="text-[15px] text-sub">{error}</p>
        ) : (
          <Loading label="Loading decisions">
            <Skeleton height={184} radius={12} />
          </Loading>
        )}
      </div>
    </Tile>
  );
}

function hourlyDecisions(activity: ActivityResponse) {
  const now = Date.parse(activity.to);
  const start = Math.floor(now / HOUR) * HOUR - 7 * HOUR;
  const sums = Array.from({ length: 8 }, () => ({ allow: 0, ask: 0, refuse: 0 }));
  for (const b of activity.decisions) {
    const i = Math.floor((Date.parse(b.bucket) - start) / HOUR);
    if (i < 0 || i >= 8) continue;
    sums[i]!.allow += b.allow;
    sums[i]!.ask += b.ask;
    sums[i]!.refuse += b.refuse;
  }
  return sums.map((s, i) => ({
    label: new Date(start + i * HOUR).toLocaleTimeString("en-GB", { hour: "2-digit" }),
    parts: VERDICT_KEYS.map((k) => ({ value: s[k.id], color: k.color })),
  }));
}

/* ---------- Your cards ---------- */

/* ---------- Keys ---------- */

function KeysTile({ index, view, className }: { index: number; view: VaultView; className?: string }) {
  const advanced = useAdvanced();
  const ownerId = view.owner.accountId ?? view.owner.address;
  const agentId = view.agent ? (view.agent.accountId ?? view.agent.address) : null;
  return (
    <Tile index={index} label="Keys" className={className}>
      <TileHead title="Keys" />
      <ul className="mt-4 flex flex-col gap-4">
        <KeyRow id={ownerId} kind="account" href={view.owner.url} role="Owner · can withdraw and change limits" />
        <KeyRow
          id={agentId}
          kind="agent"
          href={view.agent?.url ?? null}
          role={view.agent ? (view.agent.isWorkerAgent ? "Agent · trades inside your limits" : "Agent · not Alter's") : "Agent stopped · key revoked"}
        />
      </ul>
      {advanced ? (
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Allowed stocks: {view.allowlist.length ? view.allowlist.map((t) => t.symbol).join(", ") : "none yet"}</p>
      ) : null}
      <div className="mt-5 flex flex-col gap-2">
        <RevokeTray agentSet={view.agent !== null} />
        <RestoreAgentTray agentSet={view.agent !== null} />
      </div>
    </Tile>
  );
}

/** A key holder as an account chip, with what the key may do. */
function KeyRow({ id, kind, href, role }: { id: string | null; kind: "account" | "agent"; href: string | null; role: string }) {
  return (
    <li className="flex flex-col gap-1">
      {id ? (
        <AccountChip id={id} kind={kind} size="md" href={href ?? undefined} />
      ) : (
        <span className="inline-flex items-center gap-2">
          <Avatar agent size={32} className="opacity-50" />
          <span className="text-[16px] leading-5 font-medium text-sub">Alter agent</span>
        </span>
      )}
      <p className="pl-10 text-[13px] leading-[18px] text-sub">{role}</p>
    </li>
  );
}

/* ---------- Signed out and no vault ---------- */

function SignedOut() {
  return (
    <Grid>
      <Tile className="flex flex-col-reverse gap-6 sm:flex-row sm:items-start lg:col-span-2" label="What Alter does">
        <div className="flex max-w-[560px] flex-1 flex-col">
          <h2 className="money text-[40px] leading-[46px] text-ink md:text-[56px] md:leading-[62px]">Your habit, run for you.</h2>
          <p className="mt-5 text-[17px] leading-[1.45] text-sub">
            Alter reads your vault's trades, finds a habit, proves it on your own history, and runs it from a vault only you own. Its agent trades inside limits you sign, and
            every decision is kept in a log you can check against Basescan.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <div className="sm:w-[220px]">
              <ConnectTray place="tile" />
            </div>
            <Link href={`/habits?account=${SAMPLE_ACCOUNT}`} className="pill pill-secondary">
              Try a sample account
            </Link>
          </div>
        </div>
        <Illustration name="welcome" size={160} className="sm:ml-auto" />
      </Tile>
      <Tile index={1} className="hidden !bg-transparent !p-0 lg:block" label="">
        <VaultCard className="mt-6">
          <div className="flex items-start justify-between">
            <p className="text-[15px] leading-5 font-medium">Your vault</p>
            <img src="/tokens/eth.svg" alt="" width={28} height={28} className="size-7" />
          </div>
          <p className="text-[15px] leading-5 opacity-70">Only you can withdraw.</p>
        </VaultCard>
      </Tile>
    </Grid>
  );
}

/** Deploy your own vault straight away: your wallet signs the deployment, Alter never holds your keys. */
function DeployVault({ className, onOpenChange }: { className?: string; onOpenChange?: (open: boolean) => void }) {
  return (
    <div className={className}>
      <VaultSetupTray amount="" perTrade={null} daily={null} lead="Your vault holds your ETH and your stocks. Only you can withdraw; Alter's agent trades inside the limits you sign." label="Deploy your vault" onDone={() => {}} onOpenChange={onOpenChange} />
    </div>
  );
}

function NoVault({ onSetupOpenChange }: { onSetupOpenChange?: (open: boolean) => void }) {
  const wallet = useWallet();
  return (
    <Grid>
      <Tile className="lg:col-span-2" label="Start">
        {wallet.me ? <AccountChip id={wallet.me.accountId} size="md" /> : null}
        <h2 className="money mt-6 text-[40px] leading-[46px] text-ink md:text-[48px] md:leading-[54px]">Find a habit to start.</h2>
        <p className="mt-4 max-w-[520px] text-[17px] leading-[1.45] text-sub">
          Alter reads your trade history and shows the habits it finds. Your vault is made when you arm the first one, and it is yours: Alter only holds a key you can revoke.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <DeployVault onOpenChange={onSetupOpenChange} />
          <Link href="/habits" className="pill w-full sm:w-auto">
            Find a habit
          </Link>
        </div>
      </Tile>
      <Tile index={1} label="Your vault">
        <TileHead title="Your vault" />
        <VaultCard className="mt-8">
          <div className="flex items-start justify-between">
            <p className="text-[15px] leading-5 font-medium">Your vault</p>
            <img src="/tokens/eth.svg" alt="" width={28} height={28} className="size-7" />
          </div>
          <div className="flex items-end justify-between">
            <p className="money text-[32px] leading-[38px]">No vault yet</p>
            <Illustration name="no-vault" size={96} className="-mr-2 -mb-2" />
          </div>
        </VaultCard>
        <DeployVault className="mt-5" onOpenChange={onSetupOpenChange} />
        <Link href="/habits" className="pill mt-3 w-full">
          Find a habit
        </Link>
      </Tile>
    </Grid>
  );
}

/* ---------- Loading ---------- */

function TileSkeleton({ rows = 2, chart = 0 }: { rows?: number; chart?: number }) {
  return (
    <div className="tile">
      <Skeleton width={120} height={18} radius={6} />
      <Skeleton className="mt-6" width={180} height={40} radius={10} />
      {chart ? <Skeleton className="mt-6" height={chart} radius={12} /> : null}
      <div className="mt-6 flex flex-col gap-4">
        {Array.from({ length: rows }, (_, i) => (
          <RowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <Loading label="Loading your dashboard" data-wide className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
      <div className="flex flex-col gap-4">
        <TileSkeleton chart={150} />
      </div>
      <div className="flex flex-col gap-4">
        <TileSkeleton rows={0} chart={72} />
        <TileSkeleton rows={0} chart={56} />
      </div>
      <div className="flex flex-col gap-4">
        <TileSkeleton rows={1} />
        <TileSkeleton rows={0} chart={208} />
      </div>
    </Loading>
  );
}
