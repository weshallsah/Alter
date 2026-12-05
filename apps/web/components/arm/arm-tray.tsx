"use client";

import { Key as KeyIcon, Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { claimFirst, TxError, TxReview, TxSending, TxSuccess, TxWaiting } from "@/components/tx";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { isSell, type Call, type Vault, type VaultView } from "@/lib/types";

/** Starting per-trade limit offered for a new vault armed with a sell card, in HBAR. */
const SELL_START_LIMIT = 5;
import { hashscanTx, useWallet } from "@/lib/wallet";
import { txIdOf } from "@/lib/wallet/errors";
import { armCopy, depositCall, parseAmount, parseLimits, type ArmRequest, type ArmResult } from "./model";

type Kind = "signin" | "new" | "existing";
type Key = "connect" | "explain" | "limits" | "deploy" | "review" | "allow" | "fund" | "armed";

const FLOWS: Record<Kind, Key[]> = {
  signin: ["connect"],
  new: ["explain", "limits", "deploy", "allow", "fund", "armed"],
  existing: ["review", "allow", "armed"],
};

export interface PendingArm {
  cardId: string;
  calls: Call[];
}

/** Keeps the flow chosen when the tray opened, so signing in or deploying mid-flow does not swap it. */
function useFrozen<T>(open: boolean, live: T): T {
  const [frozen, setFrozen] = useState(live);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setFrozen(live);
  }
  return open ? frozen : live;
}

export function ArmTray({
  request,
  tokenSymbol,
  armed,
  disabledReason,
  pending,
  onPending,
  onArmed,
  label = "Arm card",
  pastel,
}: {
  request: ArmRequest;
  tokenSymbol: string;
  armed: boolean;
  /** Why arming is not offered (a mainnet habit); the pill is disabled and the reason shown beside it. */
  disabledReason: string | null;
  pending: PendingArm | null;
  onPending: (p: PendingArm | null) => void;
  onArmed: (cardId: string) => void;
  /** The pill's words before arming. */
  label?: string;
  /** On a pastel tile: the pill stays black in both themes. */
  pastel?: boolean;
}) {
  const wallet = useWallet();
  const toast = useToast();
  const tray = useTray();
  const liveKind: Kind = !wallet.me ? "signin" : wallet.me.vault ? "existing" : "new";
  const kind = useFrozen(tray.open, liveKind);

  const [key, setKey] = useState<Key>(FLOWS[kind][0]!);
  const [needsAllow, setNeedsAllow] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A buy card suggests limits from its own size; a sell card's HBAR size depends on the holding, so it starts at 5 HBAR.
  const buyHbar = isSell(request.draft.action) ? null : request.draft.action.sizeAmount;
  const [limits, setLimits] = useState(() => ({ perTrade: String(buyHbar ?? SELL_START_LIMIT), daily: String(roundUp((buyHbar ?? SELL_START_LIMIT) * 3)) }));
  const [vault, setVault] = useState<Vault | null>(null);
  const [view, setView] = useState<VaultView | null | "none">(null);
  const [arm, setArm] = useState<ArmResult | null>(null);
  const [allowTxs, setAllowTxs] = useState<string[]>([]);
  const [fund, setFund] = useState("");
  const [fundTx, setFundTx] = useState<string | null>(null);
  // UI only: the failed transaction for the error state, and first-time confetti.
  const [failedTx, setFailedTx] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<{ vault: boolean; card: boolean }>({ vault: false, card: false });
  const run = useRef(0);

  const flow = FLOWS[kind].filter((k) => k !== "allow" || needsAllow !== false);
  const step = Math.max(0, flow.indexOf(key));
  const theVault = vault ?? wallet.me?.vault ?? null;

  // A fresh flow each time the tray opens; a pending card resumes at its signature.
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setKey(FLOWS[liveKind][0]!);
      setNeedsAllow(pending ? true : null);
      setArm(pending ? { cardId: pending.cardId, calls: pending.calls, armed: false } : null);
      setBusy(null);
      setError(null);
      setVault(null);
      setAllowTxs([]);
      setFundTx(null);
      setFailedTx(null);
      setCelebrate({ vault: false, card: false });
      setFund(limits.daily);
      setView(null);
    }
  }
  useEffect(() => {
    if (!tray.open) run.current++;
  }, [tray.open]);

  // The vault's own limits, so the review shows what the card will run into.
  useEffect(() => {
    if (!tray.open || kind !== "existing") return;
    let alive = true;
    api<{ wallet: VaultView }>("/wallet").then(
      (r) => alive && setView(r.wallet),
      () => alive && setView("none"),
    );
    return () => {
      alive = false;
    };
  }, [tray.open, kind]);

  const go = (k: Key) => {
    setError(null);
    setFailedTx(null);
    setKey(k);
  };

  async function task(label: string, fn: (alive: () => boolean) => Promise<void>) {
    const id = ++run.current;
    setBusy(label);
    setError(null);
    setFailedTx(null);
    try {
      await fn(() => id === run.current);
    } catch (err) {
      const failed = txIdOf(err);
      if (failed) toast({ title: (err as Error).message, tone: "error", view: { href: hashscanTx(failed) } });
      if (id === run.current) {
        setError(err instanceof Error ? err.message : "That did not work.");
        setFailedTx(failed ?? null);
      }
    } finally {
      if (id === run.current) setBusy(null);
    }
  }

  const deploy = () =>
    task("Deploying", async (alive) => {
      const parsed = parseLimits(limits.perTrade, limits.daily);
      if (!parsed.ok) throw new Error(parsed.error);
      const r = await api<{ vault: Vault; deployTx: string }>("/vault", "POST", parsed.value);
      if (!alive()) return;
      setVault(r.vault);
      setCelebrate((c) => ({ ...c, vault: claimFirst(wallet.me?.accountId, "vault") }));
      toast({ title: `Vault ${r.vault.contractId} deployed`, view: { href: r.vault.url } });
      void wallet.refresh();
    });

  /** Ask the api for the card and the calls it needs signed; a pending card already has them. */
  const prepare = (after: Key) =>
    task("Preparing", async (alive) => {
      let result = arm;
      if (!result) {
        const r = await api<{ card: { id: string; status: string }; calls: Call[] }>(request.path, "POST", request.body);
        result = { cardId: r.card.id, calls: r.calls, armed: r.card.status === "armed" };
        if (!alive()) return;
        setArm(result);
        if (!result.armed) onPending({ cardId: result.cardId, calls: result.calls });
      }
      if (result.armed || result.calls.length === 0) {
        if (!result.armed) {
          await api(`/cards/${result.cardId}/confirm`, "POST", { txIds: [] });
          if (!alive()) return;
        }
        markArmed(result.cardId);
        setNeedsAllow(false);
        go(after);
        return;
      }
      setNeedsAllow(true);
      go("allow");
    });

  function markArmed(cardId: string) {
    setCelebrate((c) => ({ ...c, card: claimFirst(wallet.me?.accountId, "card") }));
    onPending(null);
    onArmed(cardId);
    toast({ title: `${tokenSymbol} card armed`, view: theVault ? { href: theVault.url, label: "Vault" } : undefined });
  }

  const signAllow = (after: Key) =>
    task("Signing", async (alive) => {
      if (!arm) throw new Error("Nothing to sign yet.");
      const txIds = [...allowTxs];
      for (const call of arm.calls.slice(txIds.length)) {
        // The vault may be minutes old, so the check uses the one POST /vault returned.
        const txId = await wallet.signCall(call, { vault: theVault?.contractId });
        txIds.push(txId);
        setAllowTxs([...txIds]);
        toast({ title: call.label, view: { href: hashscanTx(txId) } });
        if (!alive()) return;
      }
      setBusy("Confirming");
      await api(`/cards/${arm.cardId}/confirm`, "POST", { txIds });
      if (!alive()) return;
      markArmed(arm.cardId);
      go(after);
    });

  const signFund = () =>
    task("Signing", async (alive) => {
      const amount = parseAmount(fund);
      if (!amount.ok) throw new Error(amount.error);
      if (!theVault) throw new Error("Your vault is not ready yet.");
      const txId = await wallet.signCall(depositCall(theVault.contractId, amount.value), { vault: theVault.contractId });
      if (!alive()) return;
      setFundTx(txId);
      toast({ title: `${amount.value} HBAR deposited in your vault`, view: { href: hashscanTx(txId) } });
      setBusy("Confirming");
      await api("/wallet/refresh", "POST").catch(() => {});
      if (alive()) go("armed");
    });

  function openConnect() {
    tray.close();
    // The wallet tray lives in the top bar; open it once this one has folded back.
    setTimeout(() => document.querySelector<HTMLButtonElement>('header button[aria-haspopup="dialog"]')?.click(), 420);
  }

  const copy = armCopy(request, tokenSymbol);
  const me = wallet.me;
  const allowCall = arm?.calls[0] ?? null;
  const parsedLimits = parseLimits(limits.perTrade, limits.daily);
  const afterAllow: Key = kind === "new" ? "fund" : "armed";
  const deployed = Boolean(vault);

  const signingView = (total: number, done: number) => (busy === "Signing" ? <TxWaiting step={done + 1} total={total} /> : busy === "Confirming" ? <TxSending /> : null);
  const allowTotal = arm?.calls.length ?? 1;
  const allowDone = allowTxs.length >= allowTotal && Boolean(arm);
  const fundCall = theVault ? depositCall(theVault.contractId, parseAmount(fund || "0").ok ? fund : "0") : null;

  const content: Record<Key, TrayStep> = {
    connect: {
      key: "connect",
      title: copy.title,
      content: <Lead icon={<KeyIcon weight="bold" />}>Cards trade from a vault that is yours. Connect your wallet to make one.</Lead>,
      primary: { label: "Connect wallet", onClick: openConnect, icon: <WalletIcon weight="bold" /> },
    },
    explain: {
      key: "explain",
      title: copy.title,
      illustration: "no-vault",
      content: (
        <div>
          <p className="text-[16px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">
            Your first card needs a vault: a contract you own that holds the HBAR the agent trades with.
          </p>
          <p className="mt-4 text-[14px] leading-[1.4] text-[var(--tx-sub)]">The agent cannot go past the limits you set in it. Alter pays the deploy, about 2.1 HBAR.</p>
        </div>
      ),
      primary: { label: "Continue", onClick: () => go("limits") },
    },
    limits: {
      key: "limits",
      title: "Set your limits",
      illustration: "charter",
      content: (
        <div className="flex flex-col gap-2">
          <AmountField label="Per trade, at most" value={limits.perTrade} onChange={(v) => setLimits((l) => ({ ...l, perTrade: v }))} name="perTrade" />
          <AmountField label="Per day, at most" value={limits.daily} onChange={(v) => setLimits((l) => ({ ...l, daily: v }))} name="daily" />
          <p className="min-h-[38px] pt-1 text-[13px] leading-[1.4] text-[var(--tx-sub)]">
            {parsedLimits.ok && buyHbar !== null && buyHbar > parsedLimits.value.perTradeLimit
              ? `This card buys with ${buyHbar} HBAR, above the per-trade limit, so each trade will wait for your signature.`
              : isSell(request.draft.action)
                ? "A sale counts the HBAR it brings against these limits. Sales above the per-trade limit wait for your signature."
                : "Trades above the per-trade limit wait for your signature."}
          </p>
        </div>
      ),
      primary: { label: "Deploy vault", onClick: () => (parsedLimits.ok ? (go("deploy"), deploy()) : setError(parsedLimits.error)) },
    },
    deploy: {
      key: `deploy-${deployed ? "done" : busy ? "busy" : error ? "error" : "idle"}`,
      title: deployed ? "Vault deployed" : "Deploying your vault",
      content:
        deployed && vault ? (
          <TxSuccess title="Your vault is on Hedera testnet" illustration="vault-created" confetti={celebrate.vault}>
            <span className="mt-3 block">
              <IdLink href={vault.url} id={vault.contractId} />
            </span>
          </TxSuccess>
        ) : error && !busy ? (
          <TxError reason={error} title="The vault wasn't deployed" />
        ) : (
          <TxSending text="Deploying with your limits on Hedera testnet. About 15 seconds." />
        ),
      primary: deployed
        ? busy
          ? { label: busy, loading: true }
          : { label: "Continue", onClick: () => prepare("fund") }
        : busy
          ? { label: busy, loading: true }
          : { label: "Try again", onClick: deploy },
    },
    review: {
      key: "review",
      title: copy.title,
      illustration: "card-armed",
      content: (
        <div>
          <p className="text-[17px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">{copy.sentence}</p>
          {copy.source ? <p className="mt-2 text-[13px] leading-[1.4] text-[var(--tx-sub)]">{copy.source}</p> : null}
          <dl className="tx-rows mt-5">
            <div className="tx-row">
              <dt>Vault</dt>
              <dd>{me?.vault ? <IdLink href={me.vault.url} id={me.vault.contractId} /> : null}</dd>
            </div>
            <div className="tx-row">
              <dt>Limits</dt>
              <dd>
                {view === null ? (
                  <SkeletonText size={15} width={150} />
                ) : view === "none" ? (
                  <span className="text-[var(--tx-sub)]">Could not read them</span>
                ) : (
                  <span>
                    {view.perTradeLimit} HBAR a trade, {view.dailyCap} a day
                  </span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      ),
      primary: busy ? { label: busy, loading: true } : { label: "Arm card", onClick: () => prepare("armed") },
    },
    allow: {
      key: `allow-${busy ?? (error ? "error" : "review")}`,
      title: `Allow ${tokenSymbol}`,
      illustration: busy === null && !error ? "card-armed" : undefined,
      content: allowCall ? (
        (signingView(allowTotal, allowTxs.length) ??
        (error ? (
          <TxError
            reason={error}
            txId={failedTx}
            note={allowTxs.length > 0 && !allowDone ? `${allowTxs.length} of ${allowTotal} signed. Try again asks only for the rest.` : undefined}
          />
        ) : (
          <TxReview
            calls={arm?.calls ?? [allowCall]}
            payer={me?.accountId ?? null}
            notes={{ token: `${request.draft.action.tokenOut}, ${tokenSymbol}` }}
            txIds={allowTxs}
            note={allowDone ? "Signed. Your vault allows this token." : "Your vault only trades tokens you allow. Your wallet signs this call and pays its fee."}
          />
        )))
      ) : (
        <div className="h-[220px]" />
      ),
      primary:
        busy === "Signing" || busy === "Confirming"
          ? undefined
          : busy !== null
            ? { label: busy, loading: true }
            : allowDone
              ? { label: "Continue", onClick: () => go(afterAllow) }
              : { label: error ? "Try again" : "Sign", onClick: () => signAllow(afterAllow), icon: <WalletIcon weight="bold" /> },
    },
    fund: {
      key: `fund-${busy ?? (error ? "error" : "review")}`,
      title: "Fund your vault",
      illustration: busy === null && !(error && !fundTx) ? "deposit" : undefined,
      content:
        signingView(1, 0) ??
        (error && !fundTx ? (
          <TxError reason={error} txId={failedTx} />
        ) : (
          <div className="flex flex-col gap-4">
            <AmountField label="Deposit" value={fund} onChange={setFund} name="deposit" />
            {fundCall ? <TxReview calls={[fundCall]} payer={me?.accountId ?? null} txIds={fundTx ? [fundTx] : []} /> : null}
            <button type="button" className="tx-link self-start !text-[14px]" onClick={() => go("armed")}>
              Skip for now
            </button>
          </div>
        )),
      primary:
        busy === "Signing" || busy === "Confirming"
          ? undefined
          : busy
            ? { label: busy, loading: true }
            : fundTx
              ? { label: "Continue", onClick: () => go("armed") }
              : { label: error ? "Try again" : "Sign deposit", onClick: signFund, disabled: !parseAmount(fund).ok, icon: <WalletIcon weight="bold" /> },
    },
    armed: {
      key: "armed",
      title: `${tokenSymbol} card armed`,
      content: (
        <TxSuccess
          illustration="card-armed"
          text={copy.sentence}
          hbar={fundTx ? Number(parseAmount(fund).ok ? fund : 0) || null : null}
          txIds={[...allowTxs, ...(fundTx ? [fundTx] : [])]}
          confetti={celebrate.card}
        >
          {theVault ? (
            <span className="mt-3 block text-[13px] text-[var(--tx-sub)]">
              Trades from vault <IdLink href={theVault.url} id={theVault.contractId} small />
            </span>
          ) : null}
        </TxSuccess>
      ),
      primary: { label: "Done", onClick: tray.close },
    },
  };

  function back() {
    if (busy) return;
    const prev = flow[step - 1];
    if (prev) go(prev);
  }

  return (
    <div className="flex flex-col gap-2">
      <TrayTrigger
        tray={tray}
        disabled={armed || disabledReason !== null}
        radius={28}
        surfaceClassName={
          armed || disabledReason ? (pastel ? "bg-white/70" : "bg-tile-hi") : pastel ? "bg-[#0a0a0a] group-hover:bg-[#2a2a2a]" : "bg-primary group-hover:bg-primary-hi"
        }
        className={cx(
          "pill w-full",
          armed || disabledReason ? (pastel ? "text-on-pastel" : "text-ink") : pastel ? "text-white" : "text-on-primary",
          disabledReason && "opacity-60",
        )}
        data-testid="arm-trigger"
      >
        <TextMorph>{armed ? "Armed" : label}</TextMorph>
      </TrayTrigger>
      {disabledReason ? <span className="text-center text-[13px] text-sub">{disabledReason}</span> : null}
      {armed && me?.vault ? (
        <a href={me.vault.url} target="_blank" rel="noreferrer" className="more justify-center rounded text-[14px]">
          Trades from vault <span className="tabular-nums">{me.vault.contractId}</span> <span aria-hidden="true">›</span>
        </a>
      ) : null}
      <Tray
        tray={tray}
        steps={flow.map((k) => content[k])}
        step={step}
        onBack={key === "armed" ? undefined : back}
        locked={busy === "Confirming"}
        // The signing steps show errors in their own error state.
        error={key === "allow" || key === "fund" || (key === "deploy" && !deployed) ? null : error}
      />
    </div>
  );
}

function roundUp(n: number): number {
  return Math.ceil(n * 100) / 100;
}

function Lead({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 pb-1">
      <span className="grid size-14 flex-none place-items-center rounded-full bg-[var(--tx-primary)] text-[var(--tx-on-primary)] [&>svg]:size-6" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 text-[16px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">{children}</div>
    </div>
  );
}

function IdLink({ href, id, small }: { href: string; id: string; small?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cx("font-mono text-[var(--tx-ink)] underline-offset-4 hover:underline", small ? "text-[13px]" : "text-[14px]")}>
      {id}
    </a>
  );
}

function AmountField({ label, value, onChange, name }: { label: string; value: string; onChange: (v: string) => void; name: string }) {
  return (
    <label className="flex h-[72px] items-center gap-3 rounded-[20px] bg-[var(--tx-tile)] px-5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--tx-ink)]">
      <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-[var(--tx-sub)]">{label}</span>
      <input
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        className="tx-serif w-0 min-w-0 flex-1 bg-transparent text-right text-[32px] text-[var(--tx-ink)] outline-none placeholder:text-[var(--tx-sub)]"
      />
      <span className="flex-none text-[15px] text-[var(--tx-sub)]">HBAR</span>
    </label>
  );
}
