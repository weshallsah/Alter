"use client";

import Link from "next/link";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion, type Variants } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import { armRequest } from "@/components/arm/model";
import { PlaceState } from "@/components/place";
import { useToast } from "@/components/toast";
import { api } from "@/lib/client";
import { exitFast, spring } from "@/lib/motion";
import { habitsHeading, isAccountId, SAMPLE_ACCOUNT } from "@/lib/habits";
import type { CardRow, FoundHabit, Network } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { AccountBar } from "./account-bar";
import { Disclosure, TokenLogo } from "./bits";
import { EditTray } from "./edit-tray";
import { HabitCard, type CardState } from "./habit-card";
import { HabitDetail } from "./habit-detail";
import { editedDraft, isEdited, runReplay, type HabitEditValues } from "./model";
import { ReadingStages } from "./reading";
import { CardMetricsSlot, TeachCardSlot } from "./slots";
import { useHabitReading, type Target } from "./use-habits";
import { useLocal } from "./use-local";
import { YourCards } from "./your-cards";

type ByTarget = Record<string, string[]>;

const deal: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.96 },
  shown: { opacity: 1, y: 0, scale: 1, transition: spring },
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
  const urlTarget: Target | null = isAccountId(urlAccount)
    ? { account: urlAccount.trim(), network: params.get("network") === "mainnet" ? "mainnet" : "testnet" }
    : null;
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

  // Statuses of the signed-in account's cards, for patterns armed through POST /cards.
  const [cards, setCards] = useState<CardRow[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const loadCards = useCallback(() => {
    if (!wallet.me) {
      setCards([]);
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
    (rejected[prefix] ?? []).includes(f.evidenceHash) ||
    (own && f.card?.status === "rejected" && !(restored[prefix] ?? []).includes(f.evidenceHash));

  const stateOf = (f: FoundHabit): CardState => {
    const id = own ? f.card?.id : cardIds[armKey(f)];
    if (id && statuses[id]) return statusOf(statuses[id]);
    if (own) return statusOf(f.card?.status);
    // Armed from another browser: a card of yours with exactly these numbers.
    const d = editedDraft(f.draft, edits[keyOf(f)] ?? null);
    const same = cards.find((c) => c.action.tokenOut === d.action.tokenOut && c.action.sizeAmount === d.action.sizeAmount && sameConditions(c.conditions, d.conditions));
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
      await api("/habits/reject", "POST", { token: f.habit.token });
    } catch (err) {
      toast({ title: `Could not save the rejection: ${(err as Error).message}`, tone: "error" });
    }
  }

  function restore(f: FoundHabit) {
    setRejected((all) => ({ ...all, [prefix]: (all[prefix] ?? []).filter((h) => h !== f.evidenceHash) }));
    if (own) setRestored((all) => ({ ...all, [prefix]: [...new Set([...(all[prefix] ?? []), f.evidenceHash])] }));
  }

  const network: Network = target?.network ?? "testnet";

  return (
    <LayoutGroup>
      {wallet.me ? <YourCards cards={cards} onChanged={loadCards} /> : null}
      <AccountBar key={defaultTarget ? `${defaultTarget.network}:${defaultTarget.account}` : "none"} initial={defaultTarget} busy={reading.phase === "reading"} onRead={onRead} />
      <TeachCardSlot />

      <AnimatePresence mode="popLayout" initial={false}>
        {reading.phase === "idle" ? (
          <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: exitFast }} className="pt-10">
            {wallet.checked ? <PlaceState art="book" artWidth={220} title="Type any Hedera account to read its trading habits." /> : null}
          </motion.div>
        ) : null}

        {reading.phase === "reading" || reading.phase === "error" ? (
          <motion.div key="reading" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: exitFast }} className="pt-4">
            <ReadingStages stages={reading.stages} />
            {reading.phase === "error" ? (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <p role="alert" className="text-[15px] leading-[1.4] text-refuse">
                  {reading.error}
                </p>
                <button type="button" className="more rounded text-[15px]" onClick={() => onRead(reading.target, true)}>
                  Try again <span aria-hidden="true">›</span>
                </button>
              </div>
            ) : null}
          </motion.div>
        ) : null}

        {data && target ? (
          <motion.div key={`done-${prefix}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: exitFast }}>
            {habits.length > 0 ? (
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1 pb-6 text-[14px] leading-[1.4] text-sub" data-testid="read-summary">
                <span>
                  <span className="font-mono text-[13px] text-ink">{data.account}</span> on {networkName(data.network)}: {data.tradeCount} swap{data.tradeCount === 1 ? "" : "s"}
                  {data.seededTradeCount > 0 ? `, ${data.seededTradeCount === data.tradeCount ? "all" : data.seededTradeCount} made by Alter's seed script` : ""}.
                </span>
                <button type="button" className="more rounded" onClick={() => onRead(target, true)}>
                  Read again <span aria-hidden="true">›</span>
                </button>
              </p>
            ) : null}

            {habits.length === 0 ? (
              <PlaceState
                art="book"
                artWidth={220}
                title={habitsHeading(0, data.tradeCount)}
                hint={emptyReason(data.tradeCount, data.account, data.network)}
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {data.account !== SAMPLE_ACCOUNT ? (
                      <button type="button" className="btn btn-sm bg-chip text-ink hover:bg-chip-hi" onClick={() => onRead({ account: SAMPLE_ACCOUNT, network: "testnet" })}>
                        Try a sample account
                      </button>
                    ) : null}
                    <Link href="/chat" className="btn btn-sm bg-chip text-ink hover:bg-chip-hi">
                      Teach a card in Chat
                    </Link>
                  </div>
                }
              />
            ) : opened ? (
              <HabitDetail
                key={opened.evidenceHash}
                found={opened}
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
                      <button type="button" className="ml-auto rounded px-1 text-[14px] text-sub hover:text-ink" onClick={() => void reject(opened)}>
                        Reject
                      </button>
                    ) : null}
                  </>
                }
              />
            ) : (
              <motion.ul
                className="flex flex-col gap-4"
                initial={dealing && !reduce ? "hidden" : false}
                animate="shown"
                variants={{ shown: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } } }}
                onAnimationComplete={() => setDealing(false)}
                data-testid="habit-list"
              >
                {visible.length === 0 ? (
                  <motion.li key="all-rejected" variants={deal} className="pt-6">
                    <PlaceState art="book" artWidth={180} title={`You rejected ${hidden.length === 1 ? "the habit" : `all ${hidden.length} habits`} found here.`} />
                  </motion.li>
                ) : null}
                <AnimatePresence initial={dealing && !reduce} mode="popLayout">
                  {visible.map((f) => (
                    <motion.li
                      key={f.evidenceHash}
                      layout
                      variants={deal}
                      exit={{ opacity: 0, scale: 0.96, x: -16, transition: { duration: 0.2, ease: [0.19, 1, 0.22, 1] } }}
                    >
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
              <motion.div layout className="mt-8">
                <Disclosure label={`Rejected (${hidden.length})`}>
                  <ul className="flex flex-col" data-testid="rejected-list">
                    {hidden.map((f) => (
                      <li key={f.evidenceHash} className="flex min-h-[56px] items-center gap-3 border-b border-hair py-2 last:border-b-0">
                        <TokenLogo symbol={f.tokenSymbol} size={24} />
                        <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{f.sentence}</span>
                        <button type="button" className="btn btn-sm bg-chip text-ink hover:bg-chip-hi" onClick={() => restore(f)}>
                          Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              </motion.div>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </LayoutGroup>
  );
}

function detailReplay(found: FoundHabit, edit: HabitEditValues | null, points: Parameters<typeof runReplay>[1] | undefined) {
  if (!isEdited(found.draft, edit)) return found.replay;
  return points && points.length > 1 ? runReplay(found, points, edit) : null;
}

function sameConditions(a: CardRow["conditions"], b: CardRow["conditions"]): boolean {
  return (
    a.priceChangePct === b.priceChangePct &&
    a.windowMin === b.windowMin &&
    a.minMinutesSinceLastTrade === b.minMinutesSinceLastTrade &&
    a.maxExposurePct === b.maxExposurePct
  );
}

const networkName = (n: Network) => (n === "mainnet" ? "Mainnet" : "Testnet");

function emptyReason(tradeCount: number, account: string, network: Network): string {
  if (tradeCount === 0) return `${account} made no direct SaucerSwap swaps on ${networkName(network)} in the last year.`;
  return "No token was bought at least 5 times after a drop of 0.2% or more, so there is no habit to make a card from.";
}
