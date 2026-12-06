"use client";

import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountChip } from "@/components/account-chip";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import { armRequest } from "@/components/arm/model";
import { TokenMark } from "@/components/dashboard/rows";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { Illustration } from "@/components/illustration";
import { CardsTile } from "@/components/dashboard/your-cards";
import { PlaceState } from "@/components/place";
import { useToast } from "@/components/toast";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/cx";
import { api } from "@/lib/client";
import { exitFast, spring } from "@/lib/motion";
import { isAccountId, SAMPLE_ACCOUNT } from "@/lib/habits";
import { sizeOf } from "@/lib/card-size";
import { sideOf, type CardRow, type FoundHabit, type Network } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { AccountBar } from "./account-bar";
import { Disclosure } from "./bits";
import { EditTray } from "./edit-tray";
import { HabitCard, type CardState } from "./habit-card";
import { HabitDetail } from "./habit-detail";
import { MakeCardTile } from "./make-card-tile";
import { editedDraft, isEdited, runReplay, shortDate, type HabitEditValues } from "./model";
import { ReadingStages } from "./reading";
import { CardMetricsSlot, TeachCardSlot } from "./slots";
import { useHabitReading, type Target } from "./use-habits";
import { useLocal } from "./use-local";

type ByTarget = Record<string, string[]>;

const deal: Variants = {
  hidden: { opacity: 0, y: 8 },
  shown: { opacity: 1, y: 0, transition: spring },
};

function statusOf(status: string | undefined): CardState {
  if (status === "armed") return "armed";
  if (status === "pending_allow") return "pending";
  if (status === "paused") return "paused";
  return null;
}

export function HabitsPlace() {
  const wallet = useWallet();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const reduce = useReducedMotion();
  const { reading, read } = useHabitReading();

  const urlAccount = params.get("account") ?? "";
  const urlTarget: Target | null = isAccountId(urlAccount) ? { account: urlAccount.trim(), network: params.get("network") === "mainnet" ? "mainnet" : "testnet" } : null;
  const defaultTarget: Target | null = urlTarget ?? (wallet.me ? { account: wallet.me.accountId, network: "testnet" } : null);

  // With an account set (the URL's, else the signed-in one, even one signed in just now), Learn starts on its own once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !wallet.checked || !defaultTarget) return;
    started.current = true;
    void read(defaultTarget);
  }, [wallet.checked, defaultTarget, read]);

  const onRead = useCallback(
    (t: Target, fresh = false) => {
      started.current = true;
      setOpen(null);
      router.replace(`${pathname}?account=${encodeURIComponent(t.account)}&network=${t.network}`, { scroll: false });
      void read(t, fresh);
    },
    [read, router, pathname],
  );

  const target = reading.phase === "idle" ? null : reading.target;
  const prefix = target ? `${target.network}:${target.account}` : "";
  const mine = wallet.me?.accountId ?? "";

  const [rejected, setRejected] = useLocal<ByTarget>("alter.habits.rejected", {});
  const [restored, setRestored] = useLocal<ByTarget>("alter.habits.restored", {});
  const [edits, setEdits] = useLocal<Record<string, HabitEditValues>>("alter.habits.edits", {});
  const [cardIds, setCardIds] = useLocal<Record<string, string>>("alter.habits.cards", {});
  const [pendings, setPendings] = useLocal<Record<string, PendingArm>>("alter.habits.pending", {});
  const [open, setOpen] = useState<string | null>(null);
  const [dealing, setDealing] = useState(true);
  const [making, setMaking] = useState(false);

  // Statuses of the signed-in account's cards, for patterns armed through POST /cards.
  const [cards, setCards] = useState<CardRow[] | null>(null);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const loadCards = useCallback(() => {
    if (!wallet.me) {
      setCards(null);
      return setStatuses({});
    }
    api<{ cards: CardRow[] }>("/cards").then(
      (r) => {
        setCards(r.cards);
        setStatuses(Object.fromEntries(r.cards.map((c) => [c.id, c.status])));
      },
      () => {},
    );
  }, [wallet.me]);
  useEffect(loadCards, [loadCards]);

  const data = reading.phase === "done" ? reading.data : null;
  const prices = reading.phase === "done" ? reading.prices : {};
  const own = Boolean(data?.isOwner);
  const keyOf = (f: FoundHabit) => `${prefix}:${f.evidenceHash}`;
  const armKey = (f: FoundHabit) => `${mine}|${keyOf(f)}`;

  const isRejected = (f: FoundHabit) =>
    (rejected[prefix] ?? []).includes(f.evidenceHash) || (own && f.card?.status === "rejected" && !(restored[prefix] ?? []).includes(f.evidenceHash));

  const stateOf = (f: FoundHabit): CardState => {
    const id = own ? f.card?.id : cardIds[armKey(f)];
    if (id && statuses[id]) return statusOf(statuses[id]);
    if (own) return statusOf(f.card?.status);
    // Armed from another browser: a card of yours with exactly these numbers.
    const d = editedDraft(f.draft, edits[keyOf(f)] ?? null);
    const same = (cards ?? []).find(
      (c) => c.action.tokenOut === d.action.tokenOut && sideOf(c.action) === sideOf(d.action) && sizeOf(c.action) === sizeOf(d.action) && sameConditions(c.conditions, d.conditions),
    );
    return same ? statusOf(same.status) : null;
  };

  const habits = data?.habits ?? [];
  const visible = habits.filter((f) => !isRejected(f));
  const hidden = habits.filter(isRejected);
  const opened = visible.find((f) => f.evidenceHash === open) ?? null;
  const openedEdit = opened ? (edits[keyOf(opened)] ?? null) : null;
  const openedPoints = opened ? prices[opened.evidenceHash]?.points : undefined;
  const openedReplay = useMemo(() => (opened ? detailReplay(opened, openedEdit, openedPoints) : null), [opened, openedEdit, openedPoints]);

  useEffect(() => {
    if (reading.phase === "reading") setDealing(true);
  }, [reading.phase]);

  async function reject(f: FoundHabit) {
    if (open === f.evidenceHash) setOpen(null);
    setRejected((all) => ({ ...all, [prefix]: [...new Set([...(all[prefix] ?? []), f.evidenceHash])] }));
    setRestored((all) => ({ ...all, [prefix]: (all[prefix] ?? []).filter((h) => h !== f.evidenceHash) }));
    if (!own) return;
    try {
      await api("/habits/reject", "POST", { token: f.habit.token, ...(f.habit.side === "sell" ? { side: "sell" } : {}) });
    } catch (err) {
      toast({ title: `Could not save the rejection: ${(err as Error).message}`, tone: "error" });
    }
  }

  function restore(f: FoundHabit) {
    setRejected((all) => ({ ...all, [prefix]: (all[prefix] ?? []).filter((h) => h !== f.evidenceHash) }));
    if (own) setRestored((all) => ({ ...all, [prefix]: [...new Set([...(all[prefix] ?? []), f.evidenceHash])] }));
  }

  const network: Network = target?.network ?? "testnet";

  const summary =
    data && target && habits.length > 0 ? (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="read-summary">
        <AccountChip id={data.account} />
        <span className="text-[14px] leading-5 text-sub tabular-nums">
          {data.tradeCount} trade{data.tradeCount === 1 ? "" : "s"} · since {shortDate(data.period.from)}
          {data.seededTradeCount > 0 ? ` · ${data.seededTradeCount === data.tradeCount ? "all" : data.seededTradeCount} seeded by Alter` : ""}
        </span>
        <NetworkChip network={data.network} />
        <button type="button" className="more ml-auto rounded text-[14px]" onClick={() => onRead(target, true)}>
          Read again <span aria-hidden="true">›</span>
        </button>
      </div>
    ) : null;
  const readingMine = Boolean(target && target.account === mine);
  const whose = (t: Target) => (t.account === mine ? "your" : `${t.account}'s`);

  const below = (
    <>
      <AnimatePresence initial={false}>
        {wallet.me && making && !opened ? (
          <motion.div key="make-card" exit={{ opacity: 0, transition: exitFast }}>
            <MakeCardTile account={wallet.me.accountId} cards={cards} onArmed={loadCards} />
          </motion.div>
        ) : null}
      </AnimatePresence>
      <TeachCardSlot />

      <AnimatePresence mode="popLayout" initial={false}>
        {reading.phase === "idle" ? (
          <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: exitFast }}>
            {wallet.checked ? (
              <PlaceState illustration="welcome" title="Type any Hedera account to read its trading habits." hint="Found habits show up here as tiles, each with its replay." />
            ) : null}
          </motion.div>
        ) : null}

        {reading.phase === "reading" || reading.phase === "error" ? (
          <motion.div key="reading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: exitFast }} className="flex flex-col gap-4">
            <Tile label="Reading history" className="relative" data-testid="reading">
              <Illustration name={reading.phase === "error" ? "error" : "habits-read"} size={96} className="absolute top-5 right-5 md:top-6 md:right-7" />
              <div className="flex flex-wrap items-center gap-2 pr-24">
                <AccountChip id={reading.target.account} size="md" />
                <NetworkChip network={reading.target.network} />
              </div>
              <h2 className="serif-title mt-5 pr-24 text-ink">
                {reading.phase === "error"
                  ? `Couldn't read ${whose(reading.target)} trades`
                  : readingMine
                    ? "Reading your SaucerSwap trades"
                    : `Reading ${reading.target.account}'s trades`}
              </h2>
              <div className="mt-5">
                <ReadingStages stages={reading.stages} mine={readingMine} />
              </div>
              {reading.phase === "error" ? (
                <div className="mt-4">
                  <p role="alert" className="text-[15px] leading-[1.4] text-sub">
                    {reading.error}
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" className="pill pill-primary h-12" onClick={() => onRead(reading.target, true)}>
                      Try again
                    </button>
                    {reading.target.account !== SAMPLE_ACCOUNT ? (
                      <button type="button" className="pill pill-secondary h-12" onClick={() => onRead({ account: SAMPLE_ACCOUNT, network: "testnet" })}>
                        Try a sample account
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </Tile>
            {reading.phase === "reading" ? (
              <Loading label="Looking for habits" className="flex flex-col gap-4 md:grid md:grid-cols-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className={cx("tile flex flex-col gap-4", i > 0 && "hidden md:flex", i > 1 && "md:hidden")}>
                    <div className="flex items-center gap-3">
                      <Skeleton width={44} height={44} radius={22} />
                      <Skeleton width="40%" height={14} />
                    </div>
                    <Skeleton width="92%" height={16} />
                    <Skeleton width="70%" height={16} />
                    <Skeleton width="100%" height={56} radius={28} className="mt-2" />
                  </div>
                ))}
              </Loading>
            ) : null}
          </motion.div>
        ) : null}

        {data && target ? (
          <motion.div key={`done-${prefix}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: exitFast }} className="flex flex-col gap-4">
            {habits.length === 0 ? (
              <PlaceState
                illustration="habits-read"
                lead={
                  <span className="inline-flex flex-wrap items-center justify-center gap-2">
                    <AccountChip id={data.account} />
                    <NetworkChip network={data.network} />
                  </span>
                }
                title={
                  data.tradeCount === 0
                    ? `No SaucerSwap trades found for ${data.account === mine ? "you" : data.account} yet.`
                    : `No habit in ${data.account === mine ? "your" : "these"} ${data.tradeCount} trade${data.tradeCount === 1 ? "" : "s"} yet.`
                }
                hint={emptyReason(data.tradeCount, data.account === mine, data.account === SAMPLE_ACCOUNT)}
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {data.account !== SAMPLE_ACCOUNT ? (
                      <button type="button" className="pill pill-primary" onClick={() => onRead({ account: SAMPLE_ACCOUNT, network: "testnet" })}>
                        Try a sample account
                      </button>
                    ) : null}
                    <Link href="/chat" className="pill pill-secondary">
                      Teach a card in Chat
                    </Link>
                  </div>
                }
              />
            ) : opened ? (
              <HabitDetail
                key={opened.evidenceHash}
                found={opened}
                account={data.account}
                draft={editedDraft(opened.draft, edits[keyOf(opened)] ?? null)}
                replay={openedReplay}
                prices={prices[opened.evidenceHash]}
                state={stateOf(opened)}
                edited={isEdited(opened.draft, edits[keyOf(opened)] ?? null)}
                onBack={() => {
                  setDealing(false);
                  setOpen(null);
                }}
                slot={<CardMetricsSlot cardId={(own ? opened.card?.id : cardIds[armKey(opened)]) ?? null} />}
                actions={
                  <>
                    <ArmTray
                      request={armRequest({
                        found: opened,
                        draft: editedDraft(opened.draft, edits[keyOf(opened)] ?? null),
                        original: opened.draft,
                        own,
                        learnedFrom: data.account,
                        network,
                      })}
                      tokenSymbol={opened.tokenSymbol}
                      label="Arm this card"
                      pastel
                      armed={stateOf(opened) === "armed"}
                      disabledReason={network === "mainnet" ? "Alter trades on testnet, so mainnet habits are read-only." : null}
                      pending={pendings[armKey(opened)] ?? null}
                      onPending={(p) =>
                        setPendings((all) => {
                          const next = { ...all };
                          if (p) next[armKey(opened)] = p;
                          else delete next[armKey(opened)];
                          return next;
                        })
                      }
                      onArmed={(cardId) => {
                        if (!own) setCardIds((all) => ({ ...all, [armKey(opened)]: cardId }));
                        setStatuses((s) => ({ ...s, [cardId]: "armed" }));
                        loadCards();
                      }}
                    />
                    {stateOf(opened) === null ? (
                      <EditTray
                        current={editedDraft(opened.draft, edits[keyOf(opened)] ?? null)}
                        original={opened.draft}
                        tokenSymbol={opened.tokenSymbol}
                        windowMin={opened.draft.conditions.windowMin}
                        label="Change numbers"
                        surfaceClassName="bg-white/70 group-hover:bg-white"
                        className="pill w-full text-on-pastel"
                        onSave={(e) =>
                          setEdits((all) => {
                            const next = { ...all };
                            if (e) next[keyOf(opened)] = e;
                            else delete next[keyOf(opened)];
                            return next;
                          })
                        }
                      />
                    ) : null}
                    {own || stateOf(opened) === null ? (
                      <button
                        type="button"
                        className="mx-auto mt-1 h-10 rounded-full px-4 text-[14px] text-on-pastel/70 underline-offset-4 hover:text-on-pastel hover:underline"
                        onClick={() => void reject(opened)}
                      >
                        Not my habit, reject it
                      </button>
                    ) : null}
                  </>
                }
              />
            ) : (
              <motion.ul
                className="flex flex-col gap-4 md:grid md:grid-cols-2"
                initial={dealing && !reduce ? "hidden" : false}
                animate="shown"
                variants={{ shown: { transition: { staggerChildren: 0.04 } } }}
                onAnimationComplete={() => setDealing(false)}
                data-testid="habit-list"
              >
                {visible.length === 0 ? (
                  <motion.li key="all-rejected" variants={deal} className="md:col-span-2">
                    <PlaceState
                      illustration="habits-read"
                      title={`You rejected ${hidden.length === 1 ? "the habit" : `all ${hidden.length} habits`} found here.`}
                      hint="Restore one from the list below."
                    />
                  </motion.li>
                ) : null}
                <AnimatePresence initial={dealing && !reduce} mode="popLayout">
                  {visible.map((f) => (
                    <motion.li key={f.evidenceHash} layout variants={deal} exit={{ opacity: 0, scale: 0.98, transition: exitFast }}>
                      <HabitCard
                        found={f}
                        state={stateOf(f)}
                        edited={isEdited(f.draft, edits[keyOf(f)] ?? null)}
                        onOpen={() => setOpen(f.evidenceHash)}
                        onReject={!own && stateOf(f) !== null ? null : () => void reject(f)}
                      />
                    </motion.li>
                  ))}
                </AnimatePresence>
              </motion.ul>
            )}

            {hidden.length > 0 && !opened ? (
              <motion.div layout>
                <Tile label="Rejected habits">
                  <Disclosure label={`Rejected (${hidden.length})`}>
                    <ul className="flex flex-col gap-4 pt-3" data-testid="rejected-list">
                      {hidden.map((f) => (
                        <li key={f.evidenceHash} className="flex items-center gap-3">
                          <TokenMark symbol={f.tokenSymbol} tokenId={f.draft?.action?.tokenOut} />
                          <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{f.sentence}</span>
                          <button type="button" className="pill pill-secondary h-11 px-5 text-[15px]" onClick={() => restore(f)}>
                            Restore
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </Tile>
              </motion.div>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );

  // An open habit takes the whole width. Otherwise Your cards runs down the right, and everything else stacks
  // under the account bar on the left, so a long list of cards leaves no gap beside it.
  if (opened) {
    return (
      <div data-wide className="flex flex-col gap-4">
        {below}
      </div>
    );
  }
  return (
    // Two independent columns, not shared grid rows: a shared row grows to fit the tall Your cards tile and
    // leaves a gap between the account bar and the habits under it.
    <div data-wide className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
      <div className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
        <AccountBar
          key={defaultTarget ? `${defaultTarget.network}:${defaultTarget.account}` : "none"}
          initial={defaultTarget}
          busy={reading.phase === "reading"}
          onRead={onRead}
        >
          {summary}
        </AccountBar>
        <div className="order-last flex min-w-0 flex-col gap-4 lg:order-none">{below}</div>
      </div>
      <div className="lg:col-start-3 lg:row-start-1">
        {wallet.me ? (
          <CardsTile index={1} cards={cards} refresh={loadCards} addHref={null} onAdd={() => setMaking((m) => !m)} adding={making} />
        ) : (
          <SampleTile disabled={reading.phase === "reading"} onTry={() => onRead({ account: SAMPLE_ACCOUNT, network: "testnet" })} />
        )}
      </div>
    </div>
  );
}

/** Signed out: one tap reads a known account, so the place never starts empty-handed. */
function SampleTile({ onTry, disabled }: { onTry: () => void; disabled: boolean }) {
  return (
    <Tile index={1} label="Try a sample" className="flex flex-col">
      <TileHead title="No account handy?" />
      <p className="mt-2 text-[15px] leading-[1.4] text-sub">Read a testnet account that buys SAUCE on small dips, and see the habit Alter finds.</p>
      <button type="button" className="pill pill-secondary mt-6 w-full" disabled={disabled} onClick={onTry}>
        Try a sample account
      </button>
    </Tile>
  );
}

function detailReplay(found: FoundHabit, edit: HabitEditValues | null, points: Parameters<typeof runReplay>[1] | undefined) {
  if (!isEdited(found.draft, edit)) return found.replay;
  return points && points.length > 1 ? runReplay(found, points, edit) : null;
}

function sameConditions(a: CardRow["conditions"], b: CardRow["conditions"]): boolean {
  return a.priceChangePct === b.priceChangePct && a.windowMin === b.windowMin && a.minMinutesSinceLastTrade === b.minMinutesSinceLastTrade && a.maxExposurePct === b.maxExposurePct;
}

/** "on testnet": a small grey chip, so the network stays out of the sentences. */
function NetworkChip({ network }: { network: Network }) {
  return <span className="inline-flex h-6 flex-none items-center rounded-full bg-bg px-2.5 text-[12px] leading-none text-sub">on {network}</span>;
}

function emptyReason(tradeCount: number, mine: boolean, sample: boolean): string {
  if (tradeCount === 0) return `${mine ? "You made" : "This account made"} no direct SaucerSwap swaps in the last year.${sample ? "" : " A sample account shows what Alter finds."}`;
  return "Alter looks for a token bought at least 5 times after a drop of 0.2% or more, or sold as often after a rise. None was, so there is no card to make yet.";
}
