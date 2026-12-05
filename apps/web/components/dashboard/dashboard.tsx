"use client";

import { ArrowRight, Coin, Plus, ShieldCheck } from "@phosphor-icons/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useLive, useNow } from "@/components/activity/use-live";
import { shownVerdict, type ActivityResponse } from "@/components/activity/types";
import { Avatar } from "@/components/avatar";
import { ConnectTray } from "@/components/connect-tray";
import { useCardToggle } from "@/components/habits/your-cards";
import { Switch } from "@/components/switch";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { useAdvanced } from "@/lib/advanced";
import { timeAgo, usePoll } from "@/lib/client";
import { cx } from "@/lib/cx";
import { useTokenPrices, type TokenPrice } from "@/lib/prices";
import type { CardRow, DecisionRow, VaultView } from "@/lib/types";
import { formatUsd, usdOf } from "@/lib/money";
import { useUsdRate } from "@/lib/usd";
import { hbarBig, hbarText } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import { AreaChart, MiniBars, StackedBars, Stripes } from "./charts";
import { Chip, Money, Tile, TileHead } from "./tile";
import { DepositTray, RestoreAgentTray, RevokeTray, WithdrawTray } from "./vault-trays";

const SAMPLE_ACCOUNT = "0.0.11722872";
const LOGOS: Record<string, string> = { SAUCE: "/tokens/sauce.png", WBTC: "/tokens/wbtc.png", HBAR: "/tokens/hbar.png" };
const HOUR = 3_600_000;

export function Dashboard() {
  const v = useVaultState();
  if (!v.checked) return <DashboardSkeleton />;
  if (!v.signedIn) return <SignedOut />;
  if (!v.hasVault) return <NoVault />;
  if (!v.view) {
    if (v.viewError) {
      return (
        <Grid>
          <Tile className="lg:col-span-3" label="Vault">
            <TileHead title="Your vault could not be read just now." serif />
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
  /** HBAR per whole token; null when no source could price it, undefined while loading. */
  price: number | null | undefined;
}

function Body({ view, pending }: { view: VaultView; pending: number }) {
  const rate = useUsdRate();
  const prices = useTokenPrices(view.tokens.map((t) => t.tokenId));
  const activity = useLive<ActivityResponse>("/activity?range=24h", 20_000);
  const decisions = useLive<{ decisions: DecisionRow[] }>("/decisions?limit=30", 8_000);
  const cards = usePoll<{ cards: CardRow[] }>("/cards", 15_000);

  const holdings: Holding[] = view.tokens.map((t) => ({ ...t, price: priceOf(prices[t.tokenId]) }));
  const pricedHbar = view.balanceHbar + holdings.reduce((s, h) => s + (h.price ? h.amount * h.price : 0), 0);
  const unpriced = holdings.filter((h) => h.amount > 0 && h.price === null).map((h) => h.symbol);
  // Nothing priced but tokens held: say so, never a bare $0.
  const valueKnown = !(unpriced.length > 0 && pricedHbar === 0);

  return (
    <Grid>
      <Column>
        <ValueTile index={0} view={view} holdings={holdings} totalHbar={pricedHbar} rate={rate} activity={activity.data} className="order-1" />
        <TradesTile index={3} decisions={decisions.data?.decisions ?? null} error={decisions.error} rate={rate} className="order-6" />
      </Column>
      <Column>
        <TodayTile index={1} view={view} rate={rate} activity={activity.data} className="order-4" />
        <CapTile index={4} view={view} rate={rate} className="order-5" />
        <DecisionsTile index={6} activity={activity.data} error={activity.error} className="order-7" />
      </Column>
      <Column>
        <WaitsTile index={2} pending={pending} view={view} lastTickAt={activity.data?.heartbeat.lastTickAt ?? null} className="order-2" />
        <VaultCardTile index={5} view={view} totalHbar={pricedHbar} known={valueKnown} unpriced={unpriced} rate={rate} className="order-3" />
        <CardsTile index={7} cards={cards.data?.cards ?? null} error={cards.error} refresh={cards.refresh} className="order-8" />
        <KeysTile index={8} view={view} className="order-9" />
      </Column>
    </Grid>
  );
}

const priceOf = (p: TokenPrice | undefined): number | null | undefined => (p === undefined ? undefined : p.priceHbar);

function TokenMark({ symbol, size = 40, agent }: { symbol: string; size?: number; agent?: boolean }) {
  const src = LOGOS[symbol.toUpperCase()];
  return (
    <span className="relative flex-none" style={{ width: size, height: size }}>
      {src ? (
        <img src={src} alt="" width={size} height={size} className="size-full rounded-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-full bg-[#0a0a0a] text-white">
          <Coin size={Math.round(size * 0.5)} />
        </span>
      )}
      {agent ? (
        <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-tile">
          <Avatar agent size={16} />
        </span>
      ) : null}
    </span>
  );
}

/* ---------- Vault value ---------- */

function ValueTile({
  index,
  view,
  holdings,
  totalHbar,
  rate,
  activity,
  className,
}: {
  index: number;
  view: VaultView;
  holdings: Holding[];
  totalHbar: number;
  rate: number | null;
  activity: ActivityResponse | null;
  className?: string;
}) {
  const held = holdings.filter((h) => h.amount > 0);
  const loading = held.some((h) => h.price === undefined);
  const unpriced = held.filter((h) => h.price === null);
  const series = valueSeries(view, held, activity);
  const first = series?.values[0];
  const last = series?.values[series.values.length - 1];
  const change = series && first && last !== undefined && first > 0 ? ((last - first) / first) * 100 : null;
  const scale = rate ?? 1;

  return (
    <Tile index={index} label="Vault value" className={className}>
      <TileHead title="Vault value">
        {change !== null && Math.abs(change) >= 0.01 ? (
          <Chip label={`${change > 0 ? "Up" : "Down"} ${Math.abs(change).toFixed(1)}% in 24 hours at today's holdings`}>
            {change > 0 ? "+" : "−"} {Math.abs(change).toFixed(1)}%
          </Chip>
        ) : null}
      </TileHead>
      <Money
        className="mt-5"
        size={56}
        usd={loading || (unpriced.length > 0 && totalHbar === 0) ? null : usdOf(totalHbar, rate)}
        hbar={
          unpriced.length
            ? totalHbar === 0
              ? `${unpriced.map((h) => h.symbol).join(", ")} price unavailable`
              : `${hbarBig(totalHbar)} HBAR, without ${unpriced.map((h) => h.symbol).join(", ")} (price unavailable)`
            : `${hbarBig(totalHbar)} HBAR in all`
        }
      />
      <div className="mt-6">
        {series ? (
          <AreaChart values={series.values.map((x) => x * scale)} labels={series.labels} />
        ) : (
          <div className="relative">
            <AreaChart values={[totalHbar, totalHbar]} labels={hourLabels(Date.now() - 24 * HOUR, Date.now())} flat />
            <p className="absolute inset-x-0 top-[44px] text-center text-[13px] text-sub">No history yet</p>
          </div>
        )}
      </div>
      <ul className="mt-6 flex flex-col gap-4">
        <HoldingRow symbol="HBAR" amount={view.balanceHbar} valueUsd={usdOf(view.balanceHbar, rate)} />
        {holdings.map((h) => (
          <HoldingRow
            key={h.tokenId}
            symbol={h.symbol}
            amount={h.amount}
            valueUsd={h.price === undefined ? undefined : h.price === null ? null : usdOf(h.amount * h.price, rate)}
          />
        ))}
      </ul>
    </Tile>
  );
}

function HoldingRow({ symbol, amount, valueUsd }: { symbol: string; amount: number; valueUsd: string | null | undefined }) {
  return (
    <li className="flex items-center gap-3">
      <TokenMark symbol={symbol} />
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-5 font-medium text-ink">{symbol}</p>
        <p className="text-[13px] leading-[18px] text-sub tabular-nums">
          {hbarBig(amount)} {symbol}
        </p>
      </div>
      <p className={cx("text-right text-[16px] leading-5 font-medium tabular-nums", valueUsd ? "text-ink" : "text-sub")}>
        {valueUsd === undefined ? <Skeleton width={56} height={12} radius={4} /> : (valueUsd ?? "Price unavailable")}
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
    return view.balanceHbar + held.reduce((s, h, k) => s + h.amount * at(series[k]!, t), 0);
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
      <Money className="mt-5" usd={usdOf(view.spentToday, rate)} hbar={`${hbarText(view.spentToday)} of ${hbarText(view.dailyCap)} HBAR spent`} />
      <div className="mt-6">
        {bars ? <MiniBars values={bars.values} labels={bars.labels} /> : <MiniBars values={Array(12).fill(0)} labels={["12 hours ago", "Now"]} />}
      </div>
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
    if (i >= 0 && i < 12) values[i]! += p.hbar;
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
      <Money className="mt-5" usd={usdOf(view.dailyCap, rate)} hbar={`${hbarText(view.dailyCap)} HBAR a day · ${hbarText(view.remainingToday)} left`} />
      <div className="mt-6" role="meter" aria-label="Spent today against the daily cap" aria-valuemin={0} aria-valuemax={view.dailyCap} aria-valuenow={view.spentToday}>
        <Stripes value={used} />
      </div>
      <p className="mt-3 text-[13px] leading-[18px] text-sub">Resets at midnight UTC · up to {hbarText(view.perTradeLimit)} HBAR a trade</p>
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
      <div className="relative">
        {pending ? (
          <>
            <h2 className="serif-title">Waits for you</h2>
            <p className="mt-2 max-w-[300px] text-[15px] leading-[1.4]">
              {pending === 1 ? "One trade is" : `${pending} trades are`} over your per-trade limit. Alter asked first; it needs your signature.
            </p>
            <Link href="/approvals" className="pill pill-ink mt-6 w-full">
              Review
            </Link>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Avatar agent size={44} />
              <h2 className="serif-title">{view.paused ? "Alter is paused" : view.agent ? "Alter is watching" : "Alter has no key"}</h2>
            </div>
            <p className="mt-3 max-w-[300px] text-[15px] leading-[1.4]">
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
  totalHbar,
  known,
  unpriced,
  rate,
  className,
}: {
  index: number;
  view: VaultView;
  totalHbar: number;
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
              {view.vaultId}
            </a>
          </div>
          <img src="/tokens/hedera.svg" alt="Hedera" width={28} height={28} className="size-7" />
        </div>
        <div className="flex items-end justify-between">
          <div>
            <p className="money text-[40px] leading-[44px]">{(known && usdOf(totalHbar, rate)) || "$–"}</p>
            <p className="text-[13px] leading-[18px] tabular-nums opacity-70">
              {known ? `${hbarBig(totalHbar)} HBAR${unpriced.length ? `, without ${unpriced.join(", ")}` : ""}` : `${unpriced.join(", ")} price unavailable`}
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

function tradeTitle(d: DecisionRow): string {
  const sym = d.intent.tokenOutSymbol ?? d.intent.tokenOut;
  if (d.event === "approved") return `Bought ${sym}`;
  if (d.event === "rejected") return "You declined";
  const v = shownVerdict(d).verdict;
  return v === "allow" ? `Bought ${sym}` : v === "ask" ? "Asked you" : v === "pending" ? "Confirming" : "Refused";
}

function TradesTile({ index, decisions, error, rate, className }: { index: number; decisions: DecisionRow[] | null; error: string | null; rate: number | null; className?: string }) {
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
          {rows.map((d) => {
            const done = d.event === "approved" || (d.event === "evaluated" && shownVerdict(d).verdict === "allow");
            const href = d.txUrl ?? d.hcsMessageUrl ?? d.hcsUrl;
            const inner = (
              <>
                <TokenMark symbol={d.intent.tokenOutSymbol ?? ""} agent />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[16px] leading-5 font-medium text-ink">{tradeTitle(d)}</p>
                  <p className="text-[13px] leading-[18px] text-sub">{when(d.createdAt)}</p>
                </div>
                <div className="text-right">
                  <p className={cx("text-[16px] leading-5 font-medium tabular-nums", done ? "text-ink" : "text-sub")}>
                    {rate === null ? "$–" : `${done ? "-" : ""}${formatUsd(d.intent.amountIn * rate)}`}
                  </p>
                  <p className="text-[13px] leading-[18px] text-sub tabular-nums">{hbarText(d.intent.amountIn)} HBAR</p>
                </div>
              </>
            );
            return (
              <li key={d.id}>
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" className="-m-1 flex items-center gap-3 rounded-[16px] p-1 transition-colors hover:bg-tile-hi">
                    {inner}
                  </a>
                ) : (
                  <div className="flex items-center gap-3">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Tile>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(",", " ·");

function RowSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton width={40} height={40} radius="50%" />
      <div className="flex flex-1 flex-col gap-1.5">
        <Skeleton width="50%" height={12} radius={4} />
        <Skeleton width="30%" height={10} radius={4} />
      </div>
      <Skeleton width={56} height={12} radius={4} />
    </div>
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

function CardsTile({ index, cards, error, refresh, className }: { index: number; cards: CardRow[] | null; error: string | null; refresh: () => void; className?: string }) {
  const toggle = useCardToggle(refresh);
  const shown = cards?.filter((c) => c.status === "armed" || c.status === "paused") ?? null;
  return (
    <Tile index={index} label="Your cards" className={className}>
      <TileHead title="Your cards">
        <Link href="/habits" aria-label="Add a card from a habit" className="flex size-12 items-center justify-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-hi">
          <Plus size={20} weight="bold" />
        </Link>
      </TileHead>
      {shown === null ? (
        error ? (
          <p className="mt-4 text-[15px] text-sub">{error}</p>
        ) : (
          <Loading label="Loading cards" className="mt-4 flex flex-col gap-4">
            <RowSkeleton />
            <RowSkeleton />
          </Loading>
        )
      ) : shown.length === 0 ? (
        <p className="mt-4 text-[15px] leading-[1.4] text-sub">No cards armed. Find a habit and arm it to start.</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {shown.map((c) => {
            const on = toggle.isOn(c);
            return (
              <li key={c.id} className="flex items-center gap-3">
                <TokenMark symbol={c.tokenSymbol} />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-[15px] leading-5 text-ink">{c.sentence}</p>
                  <p className="text-[13px] leading-[18px] text-sub">{on ? "On" : "Paused"}</p>
                </div>
                <Switch checked={on} onChange={(next) => void toggle.set(c, next)} disabled={toggle.isBusy(c)} label={`${c.sentence} ${on ? "is on" : "is paused"}`} />
              </li>
            );
          })}
        </ul>
      )}
      <p aria-live="polite" className="min-h-[18px] pt-2 text-[13px] leading-[18px] text-refuse">
        {toggle.error ?? ""}
      </p>
    </Tile>
  );
}

/* ---------- Keys ---------- */

function KeysTile({ index, view, className }: { index: number; view: VaultView; className?: string }) {
  const advanced = useAdvanced();
  const ownerId = view.owner.accountId ?? view.owner.address;
  const agentId = view.agent ? (view.agent.accountId ?? view.agent.address) : null;
  return (
    <Tile index={index} label="Keys" className={className}>
      <TileHead title="Keys" />
      <ul className="mt-4 flex flex-col gap-4">
        <KeyRow avatar={<Avatar accountId={view.owner.accountId ?? view.owner.address} size={40} />} title="You" sub="Owner · can withdraw and change limits" id={ownerId} href={view.owner.url} />
        <KeyRow
          avatar={<Avatar agent size={40} />}
          title="Alter"
          sub={view.agent ? (view.agent.isWorkerAgent ? "Agent · trades inside your limits" : "Agent · not Alter's") : "Agent · key revoked"}
          id={agentId}
          href={view.agent?.url ?? null}
        />
      </ul>
      {advanced ? (
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Allowed tokens: {view.allowlist.length ? view.allowlist.map((t) => t.symbol).join(", ") : "none yet"}</p>
      ) : null}
      <div className="mt-5 flex flex-col gap-2">
        <RevokeTray agentSet={view.agent !== null} />
        <RestoreAgentTray agentSet={view.agent !== null} />
      </div>
    </Tile>
  );
}

function KeyRow({ avatar, title, sub, id, href }: { avatar: ReactNode; title: string; sub: string; id: string | null; href: string | null }) {
  return (
    <li className="flex items-center gap-3">
      {avatar}
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-5 font-medium text-ink">{title}</p>
        <p className="truncate text-[13px] leading-[18px] text-sub">{sub}</p>
      </div>
      {id ? (
        href ? (
          <a href={href} target="_blank" rel="noreferrer" className="flex-none text-[13px] text-ink tabular-nums hover:underline">
            {shortId(id)}
          </a>
        ) : (
          <span className="flex-none text-[13px] text-ink tabular-nums">{shortId(id)}</span>
        )
      ) : (
        <span className="flex-none text-[13px] text-sub">None</span>
      )}
    </li>
  );
}

const shortId = (id: string) => (id.startsWith("0x") ? `${id.slice(0, 6)}…${id.slice(-4)}` : id);

/* ---------- Signed out and no vault ---------- */

function SignedOut() {
  return (
    <Grid>
      <Tile className="lg:col-span-2" label="What Alter does">
        <div className="flex max-w-[560px] flex-col">
          <h2 className="money text-[40px] leading-[46px] text-ink md:text-[56px] md:leading-[62px]">Your habit, run for you.</h2>
          <p className="mt-5 text-[17px] leading-[1.45] text-sub">
            Alter reads your SaucerSwap trades, finds a habit, proves it on your own history, and runs it from a vault only you own. Its agent trades inside limits you sign, and every
            decision is written to Hedera.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <div className="sm:w-[220px]">
              <ConnectTray place="tile" />
            </div>
            <Link href={`/habits?account=${SAMPLE_ACCOUNT}&network=testnet`} className="pill pill-secondary">
              Try a sample account
            </Link>
          </div>
        </div>
      </Tile>
      <Tile index={1} className="hidden !bg-transparent !p-0 lg:block" label="">
        <VaultCard className="mt-6">
          <div className="flex items-start justify-between">
            <p className="text-[15px] leading-5 font-medium">Your vault</p>
            <img src="/tokens/hedera.svg" alt="" width={28} height={28} className="size-7" />
          </div>
          <p className="text-[15px] leading-5 opacity-70">Only you can withdraw.</p>
        </VaultCard>
      </Tile>
    </Grid>
  );
}

function NoVault() {
  const wallet = useWallet();
  return (
    <Grid>
      <Tile className="lg:col-span-2" label="Start">
        <div className="flex items-center gap-3">
          <Avatar accountId={wallet.me?.accountId} size={44} />
          <p className="text-[15px] text-sub tabular-nums">{wallet.me?.accountId}</p>
        </div>
        <h2 className="money mt-6 text-[40px] leading-[46px] text-ink md:text-[48px] md:leading-[54px]">Find a habit to start.</h2>
        <p className="mt-4 max-w-[520px] text-[17px] leading-[1.45] text-sub">
          Alter reads your SaucerSwap history and shows the habits it finds. Your vault is made when you arm the first one, and it is yours: Alter only holds a key you can revoke.
        </p>
        <Link href="/habits" className="pill pill-primary mt-8 w-full sm:w-auto">
          Find a habit
        </Link>
      </Tile>
      <Tile index={1} label="Your vault">
        <TileHead title="Your vault" />
        <VaultCard className="mt-8">
          <div className="flex items-start justify-between">
            <p className="text-[15px] leading-5 font-medium">Your vault</p>
            <img src="/tokens/hedera.svg" alt="" width={28} height={28} className="size-7" />
          </div>
          <p className="money text-[32px] leading-[38px]">No vault yet</p>
        </VaultCard>
        <Link href="/habits" className="pill pill-primary mt-5 w-full">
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
