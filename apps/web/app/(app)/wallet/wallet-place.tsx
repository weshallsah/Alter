"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TokenLogo } from "@/components/habits/bits";
import { NumberField } from "@/components/number-field";
import { SignTray } from "@/components/sign-tray";
import { Skeleton, SkeletonRow, SkeletonText } from "@/components/skeleton";
import { TrayTrigger, useTray } from "@/components/tray";
import { VaultGate } from "@/components/vault-gate";
import { api } from "@/lib/client";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import type { AgentPlan, Call, Status, VaultView } from "@/lib/types";
import { depositCall, hbarBig, hbarText, parseHbar, withdrawCall, ZERO_ADDRESS } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";

export function WalletPlace() {
  return (
    <VaultGate
      art="wallet"
      artWidth={170}
      noVault={{ title: "Your vault appears when you arm your first habit.", hint: "It is yours: Alter holds a key you can revoke at any time." }}
      skeleton={<WalletSkeleton />}
    >
      {(view) => <WalletBody view={view} />}
    </VaultGate>
  );
}

function WalletBody({ view }: { view: VaultView }) {
  const used = Math.min(1, view.dailyCap > 0 ? view.spentToday / view.dailyCap : 0);
  const advanced = useAdvanced();
  const prices = useTokenPrices(view.tokens.map((t) => t.tokenId));
  const valued = view.tokens.map((t) => ({ ...t, price: prices[t.tokenId] ?? null }));
  const unpriced = valued.filter((t) => t.price === null && t.amount > 0);
  const total = view.balanceHbar + valued.reduce((sum, t) => sum + (t.price === null ? 0 : t.amount * t.price), 0);
  const parts = [`${hbarBig(view.balanceHbar)} HBAR`, ...valued.filter((t) => t.amount > 0).map((t) => `${hbarBig(t.amount)} ${t.symbol}`)];

  return (
    <div>
      <section aria-label="Total value">
        <BigHbar value={total} />
        <p className="mt-2 text-[15px] leading-5 tracking-[-0.01em] text-sub">
          {unpriced.length === valued.filter((t) => t.amount > 0).length && unpriced.length > 0
            ? `and ${listWords(unpriced.map((t) => `${hbarBig(t.amount)} ${t.symbol}`))}`
            : parts.length > 1
              ? listWords(parts)
              : "In your vault"}
          {advanced ? (
            <>
              {" · "}
              <a href={view.url} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-ink underline-offset-2 hover:underline">
                {view.vaultId}
              </a>
            </>
          ) : null}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <DepositTray view={view} />
          <WithdrawTray view={view} />
        </div>
      </section>

      <Group label="Today">
        <p className="text-[17px] leading-[1.35] tracking-[-0.01em] text-ink tabular-nums">
          {hbarText(view.spentToday)} of {hbarText(view.dailyCap)} HBAR used
        </p>
        <div
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-chip"
          role="meter"
          aria-label="Spent today against the daily cap"
          aria-valuemin={0}
          aria-valuemax={view.dailyCap}
          aria-valuenow={view.spentToday}
        >
          <motion.div
            className="h-full origin-left rounded-full bg-accent"
            initial={false}
            animate={{ scaleX: used }}
            transition={spring}
          />
        </div>
        <p className="mt-2 text-[13px] leading-[1.4] text-sub">
          {hbarText(view.remainingToday)} HBAR left · resets at midnight UTC
        </p>
      </Group>

      <Group label="Holdings">
        <ul>
          <Row label="HBAR" logo="HBAR">
            <Amount value={view.balanceHbar} unit="HBAR" />
          </Row>
          {valued.map((t) => (
            <Row key={t.tokenId} label={t.symbol} logo={t.symbol} sub={advanced ? <span className="font-mono">{t.tokenId}</span> : undefined}>
              <Amount value={t.amount} unit={t.symbol} />
              <p className="text-[13px] leading-[18px] text-sub tabular-nums">{t.price === null ? "Price unknown" : `≈ ${hbarBig(round2(t.amount * t.price))} HBAR`}</p>
            </Row>
          ))}
        </ul>
      </Group>

      <Group label="Keys">
        <ul>
          <Row label="Owner" sub="You">
            <IdLink id={view.owner.accountId ?? view.owner.address} href={view.owner.url} />
          </Row>
          <Row
            label="Agent"
            sub={view.agent ? (view.agent.isWorkerAgent ? "Alter" : "Not Alter's agent") : "Revoked"}
          >
            {view.agent ? <IdLink id={view.agent.accountId ?? view.agent.address} href={view.agent.url} /> : <span className="text-[15px] text-sub">None</span>}
          </Row>
          {advanced ? (
            <Row label="Allowed tokens">
              <span className="text-[15px] text-ink">{view.allowlist.length ? view.allowlist.map((t) => t.symbol).join(", ") : "None yet"}</span>
            </Row>
          ) : null}
        </ul>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <Link href="/charter" className="more rounded text-[15px]">
            Limits and tokens <span aria-hidden="true">›</span>
          </Link>
          <RevokeTray agentSet={view.agent !== null} />
          <RestoreAgentTray agentSet={view.agent !== null} />
        </div>
      </Group>
    </div>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "a", "a and b", "a, b and c". */
function listWords(items: string[]): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function Amount({ value, unit }: { value: number; unit: string }) {
  return (
    <p className="text-[15px] leading-5 text-ink tabular-nums">
      {hbarBig(value)} <span className="text-sub">{unit}</span>
    </p>
  );
}

/**
 * HBAR per token for the vault's tokens: the api's /status prices first, else the last pool price of the
 * past week from /habits/prices. Unknown stays null; it is never guessed.
 */
function useTokenPrices(tokenIds: string[]): Record<string, number | null> {
  const key = [...tokenIds].sort().join(",");
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const ids = key.split(",");
    (async () => {
      const found: Record<string, number | null> = {};
      try {
        const status = await api<Status>("/status");
        for (const t of status.wallet?.tokens ?? []) if (t.priceHbar !== null && t.priceHbar > 0) found[t.tokenId] = t.priceHbar;
      } catch {}
      await Promise.all(
        ids
          .filter((id) => !(id in found))
          .map(async (id) => {
            const to = new Date();
            const from = new Date(to.getTime() - 7 * 86_400_000 + 60_000);
            const q = new URLSearchParams({ token: id, network: "testnet", from: from.toISOString(), to: to.toISOString() });
            try {
              const res = await fetch(`/habits/prices?${q}`, { cache: "no-store" });
              const body = (await res.json()) as { points?: { price: number }[] };
              const last = body.points?.[body.points.length - 1];
              found[id] = res.ok && last ? last.price : null;
            } catch {
              found[id] = null;
            }
          }),
      );
      if (alive) setPrices(found);
    })();
    return () => {
      alive = false;
    };
  }, [key]);
  return prices;
}

/** The balance, large; a new value crossfades in with a small lift. */
function BigHbar({ value }: { value: number }) {
  const text = value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const reduce = useReducedMotion();
  return (
    <p className="flex items-baseline gap-2.5 text-ink" aria-label={`${text} HBAR in all`}>
      <span className="relative inline-flex overflow-hidden text-[64px] leading-[72px] font-medium tracking-[-0.045em] tabular-nums md:text-[76px] md:leading-[84px]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={text}
            aria-hidden="true"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14, filter: "blur(3px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -14, filter: "blur(3px)", transition: exitFast }}
          >
            {text}
          </motion.span>
        </AnimatePresence>
      </span>
      <span aria-hidden="true" className="text-[22px] tracking-[-0.01em] text-sub">
        HBAR
      </span>
    </p>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="mt-9" aria-label={label}>
      <h2 className="mb-3 text-[13px] leading-4 text-sub">{label}</h2>
      {children}
    </section>
  );
}

function Row({ label, sub, logo, children }: { label: string; sub?: ReactNode; logo?: string; children: ReactNode }) {
  return (
    <li className="flex min-h-[56px] items-center justify-between gap-6 border-b border-hair py-2 last:border-b-0">
      <div className="flex min-w-0 items-center gap-3">
        {logo ? <TokenLogo symbol={logo} size={28} /> : null}
        <div className="min-w-0">
          <p className="text-[15px] leading-5 tracking-[-0.01em] text-ink">{label}</p>
          {sub ? <p className="text-[13px] leading-[18px] text-sub">{sub}</p> : null}
        </div>
      </div>
      <div className="min-w-0 flex-none text-right">{children}</div>
    </li>
  );
}

function IdLink({ id, href }: { id: string; href: string | null }) {
  const cls = "font-mono text-[13.5px] text-ink";
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={cx(cls, "underline-offset-2 hover:underline")}>
      {id}
    </a>
  ) : (
    <span className={cls}>{id}</span>
  );
}

async function afterSign() {
  await api("/wallet/refresh", "POST");
}

function DepositTray({ view }: { view: VaultView }) {
  const tray = useTray();
  const vault = useVaultState();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const amount = useRef("");
  // State as well as the ref: the done text must re-render the tray with the amount.
  const [shown, setShown] = useState("");

  return (
    <>
      <TrayTrigger tray={tray} className="btn text-on-accent" radius={20}>
        Deposit
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{
          title: "Deposit",
          content: (
            <NumberField
              label="Amount to deposit"
              unit="HBAR"
              value={text}
              invalid={Boolean(error)}
              onChange={(v) => {
                setText(v);
                setError(null);
              }}
            />
          ),
          next: () => {
            const p = parseHbar(text);
            if ("error" in p) return setError(p.error), p.error;
            amount.current = p.hbar;
            setShown(p.hbar);
            return null;
          },
        }}
        formError={error}
        reviewTitle="Review deposit"
        plan={async () => [depositCall(view.vaultId, amount.current)]}
        commit={async () => {
          await afterSign();
          await vault.refresh();
          setText("");
        }}
        done={{ title: "Deposited", text: `${shown} HBAR is in your vault.`, toast: `Deposited ${shown} HBAR into your vault.` }}
      />
    </>
  );
}

function WithdrawTray({ view }: { view: VaultView }) {
  const tray = useTray();
  const vault = useVaultState();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const amount = useRef("");
  // State as well as the ref: the done text must re-render the tray with the amount.
  const [shown, setShown] = useState("");
  const empty = view.balanceHbar <= 0;

  return (
    <>
      <TrayTrigger
        tray={tray}
        className={cx("btn text-ink", empty && "opacity-50")}
        surfaceClassName="bg-chip group-hover:bg-chip-hi"
        radius={20}
        disabled={empty}
        title={empty ? "The vault is empty" : undefined}
      >
        Withdraw
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{
          title: "Withdraw",
          content: (
            <div>
              <NumberField
                label="Amount to withdraw"
                unit="HBAR"
                value={text}
                invalid={Boolean(error)}
                onChange={(v) => {
                  setText(v);
                  setError(null);
                }}
                hint={`The vault holds ${hbarText(view.balanceHbar)} HBAR.`}
              />
              <button
                type="button"
                className="more mt-2 rounded px-1 text-[15px]"
                onClick={() => {
                  setText(hbarText(view.balanceHbar));
                  setError(null);
                }}
              >
                Withdraw all <span aria-hidden="true">›</span>
              </button>
            </div>
          ),
          next: () => {
            const p = parseHbar(text);
            if ("error" in p) return setError(p.error), p.error;
            if (p.value > view.balanceHbar) {
              const words = `The vault holds ${hbarText(view.balanceHbar)} HBAR.`;
              return setError(words), words;
            }
            amount.current = p.hbar;
            setShown(p.hbar);
            return null;
          },
        }}
        formError={error}
        reviewTitle="Review withdrawal"
        reviewNote="The amount is in tinybar: 1 HBAR is 100,000,000."
        plan={async () => [withdrawCall(view.vaultId, amount.current)]}
        commit={async () => {
          await afterSign();
          await vault.refresh();
          setText("");
        }}
        done={{ title: "Withdrawn", text: `${shown} HBAR is back in your account.`, toast: `Withdrew ${shown} HBAR to your account.` }}
      />
    </>
  );
}

// Both agent trays stay mounted so a finished flow keeps its tray open after the agent changes.
function RevokeTray({ agentSet }: { agentSet: boolean }) {
  const tray = useTray();
  const vault = useVaultState();
  return (
    <>
      {agentSet || tray.open ? (
        <TrayTrigger tray={tray} className="btn btn-sm text-refuse" surfaceClassName="bg-chip group-hover:bg-chip-hi" radius={15}>
          Revoke agent
        </TrayTrigger>
      ) : null}
      <SignTray
        tray={tray}
        reviewTitle="Revoke the agent"
        reviewNote="The agent can no longer trade from your vault. Funds and limits stay, and you can hand the key back later."
        plan={async () => (await api<AgentPlan>("/wallet/agent/revoke", "POST", { confirm: "revoke" })).calls}
        hold={{ label: "Hold to revoke", busyLabel: "Revoking", doneLabel: "Revoked", description: "Press and hold to take the agent's key away from your vault." }}
        commit={async (txIds) => {
          await api("/wallet/agent/confirm", "POST", { agent: ZERO_ADDRESS, txIds });
          await vault.refresh();
        }}
        done={{ title: "Agent revoked", text: "Nothing can trade from your vault now.", toast: "Agent revoked. Nothing can trade from your vault." }}
      />
    </>
  );
}

function RestoreAgentTray({ agentSet }: { agentSet: boolean }) {
  const tray = useTray();
  const vault = useVaultState();
  const target = useRef<string | null>(null);
  return (
    <>
      {!agentSet || tray.open ? (
        <TrayTrigger tray={tray} className="more rounded text-[15px]" surfaceClassName="bg-transparent" radius={6}>
          Hand the key back to Alter <span aria-hidden="true">›</span>
        </TrayTrigger>
      ) : null}
      <SignTray
        tray={tray}
        reviewTitle="Hand the key back"
        plan={async (): Promise<Call[]> => {
          const status = await api<Status>("/status");
          if (!status.agent) throw new Error("This server has no agent account set up.");
          const plan = await api<AgentPlan>("/wallet/agent", "POST", { agent: status.agent.accountId, confirm: true });
          target.current = plan.agent?.address ?? null;
          return plan.calls;
        }}
        commit={async (txIds) => {
          await api("/wallet/agent/confirm", "POST", { agent: target.current, txIds });
          await vault.refresh();
        }}
        done={{ title: "Agent restored", text: "Alter's agent holds the key again.", toast: "Alter's agent can trade from your vault again." }}
      />
    </>
  );
}

function WalletSkeleton() {
  return (
    <div role="status" aria-label="Loading your vault">
      <span className="flex h-[72px] items-center md:h-[84px]">
        <Skeleton className="h-[48px] w-[150px] md:h-[56px]" radius={10} />
      </span>
      <div className="mt-3">
        <SkeletonText size={13} lineHeight={16 / 13} width={180} />
      </div>
      <div className="mt-8 flex gap-3">
        <Skeleton className="h-10 w-[104px]" radius={20} />
        <Skeleton className="h-10 w-[112px]" radius={20} />
      </div>
      <div className="mt-9">
        <SkeletonText size={13} lineHeight={16 / 13} width={44} />
        <div className="mt-3">
          <SkeletonText size={17} width="44%" />
        </div>
        <Skeleton className="mt-3 h-1.5 w-full" radius={3} />
      </div>
      <div className="mt-9">
        <SkeletonRow />
        <SkeletonRow />
      </div>
    </div>
  );
}
