"use client";

import { Disclaimers, TestStockTag } from "@/components/disclaimers";
import { DISCLAIMER_NO_ADVICE, DISCLAIMER_TEST_TOKENS } from "@/lib/disclaimers";
import { Key as KeyIcon, Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { claimFirst, TxError, TxReview, TxSending, TxSuccess, TxWaiting, useInlineIds } from "@/components/tx";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { isSell, type Call, type Vault, type VaultView } from "@/lib/types";
import { shortAddress } from "@/lib/address";
import { basescanTx, useWallet } from "@/lib/wallet";
import { txIdOf } from "@/lib/wallet/errors";
import { armCopy, depositCall, parseAmount, parseLimits, type ArmRequest, type ArmResult } from "./model";
import { DeployContent, deployVault, ExplainContent, FundContent, IdLink, Lead, limitsFor, LimitsContent } from "./vault-steps";

/** Starting per-trade limit offered for a new vault armed with a sell card, in ETH. */
const SELL_START_LIMIT = 0.001;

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
  /** Several stocks armed together: each card and the calls it waits for. `calls` holds them all, in order. */
  parts?: ArmPart[];
}

/** One card of a combined arm. */
export interface ArmPart {
  cardId: string;
  calls: Call[];
  armed: boolean;
}

/** One more stock armed in the same flow as `request`. */
export interface MoreArm {
  request: ArmRequest;
  tokenSymbol: string;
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
  disabledReason = null,
  pending,
  onPending,
  onArmed,
  label = "Arm card",
  pastel,
  more = [],
}: {
  request: ArmRequest;
  tokenSymbol: string;
  /** More stocks with the same rule: one button, one flow, every allow call signed in a row. */
  more?: MoreArm[];
  armed: boolean;
  /** Why arming is not offered (a mainnet habit); the pill is disabled and the reason shown beside it. */
  disabledReason?: string | null;
  pending: PendingArm | null;
  onPending: (p: PendingArm | null) => void;
  /** Called once per card armed, with the request it was armed from (`request`, then each of `more`). */
  onArmed: (cardId: string, request: ArmRequest) => void;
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
  // A buy card suggests limits from its own size; a sell card's ETH size depends on the holding, so it starts at 0.001 ETH.
  const buyEth = isSell(request.draft.action) ? null : request.draft.action.sizeAmount;
  const [limits, setLimits] = useState(() => limitsFor(buyEth ?? SELL_START_LIMIT));
  const [vault, setVault] = useState<Vault | null>(null);
  const [view, setView] = useState<VaultView | null | "none">(null);
  const [arm, setArm] = useState<ArmResult | null>(null);
  // Every card of this flow, made so far; a retry after a failed POST only makes the rest.
  const [parts, setParts] = useState<ArmPart[]>([]);
  // The stocks of this flow stay as they were when the tray opened, even as some show as armed meanwhile.
  const requests = useFrozen(tray.open, [{ request, tokenSymbol }, ...more]);
  const symbols = requests.map((r) => r.tokenSymbol).join(", ");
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
      setParts(pending ? (pending.parts ?? [{ cardId: pending.cardId, calls: pending.calls, armed: false }]) : []);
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
      if (failed) toast({ title: (err as Error).message, tone: "error", view: { href: basescanTx(failed) } });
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
      const made = await deployVault(wallet, limits);
      if (!alive()) return;
      setVault(made);
      setCelebrate((c) => ({ ...c, vault: claimFirst(wallet.me?.accountId, "vault") }));
      toast({ title: `Vault ${shortAddress(made.contractId)} deployed`, view: { href: made.url } });
      void wallet.refresh();
    });

  /** Confirm every card of the flow that is not armed yet (the api checks the vault now allows its stock). */
  async function confirmAll(all: ArmPart[], txIds: string[], alive: () => boolean): Promise<boolean> {
    for (const part of all) {
      if (part.armed) continue;
      await api(`/cards/${part.cardId}/confirm`, "POST", { txIds });
      if (!alive()) return false;
    }
    return true;
  }

  /** Ask the api for each card and the calls it needs signed; a pending flow already has them. */
  const prepare = (after: Key) =>
    task("Preparing", async (alive) => {
      let result = arm;
      let all = parts;
      if (!result) {
        all = [...parts];
        for (const r of requests.slice(all.length)) {
          const made = await api<{ card: { id: string; status: string }; calls: Call[] }>(r.request.path, "POST", r.request.body);
          all.push({ cardId: made.card.id, calls: made.calls, armed: made.card.status === "armed" });
          if (!alive()) return;
          setParts([...all]);
        }
        result = { cardId: all[0]!.cardId, calls: all.flatMap((p) => p.calls), armed: all.every((p) => p.armed) };
        setArm(result);
        if (!result.armed) onPending({ cardId: result.cardId, calls: result.calls, ...(all.length > 1 ? { parts: all } : {}) });
      }
      if (result.armed || result.calls.length === 0) {
        if (!result.armed && !(await confirmAll(all, [], alive))) return;
        markArmed(all);
        setNeedsAllow(false);
        go(after);
        return;
      }
      setNeedsAllow(true);
      go("allow");
    });

  function markArmed(all: ArmPart[]) {
    setCelebrate((c) => ({ ...c, card: claimFirst(wallet.me?.accountId, "card") }));
    onPending(null);
    all.forEach((p, i) => onArmed(p.cardId, requests[i]!.request));
    toast({ title: `${symbols} ${all.length > 1 ? "cards" : "card"} armed`, view: theVault ? { href: theVault.url, label: "Vault" } : undefined });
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
        toast({ title: call.label, view: { href: basescanTx(txId) } });
        if (!alive()) return;
      }
      setBusy("Confirming");
      if (!(await confirmAll(parts, txIds, alive))) return;
      markArmed(parts);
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
      toast({ title: `${amount.value} ETH deposited in your vault`, view: { href: basescanTx(txId) } });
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
  const many = more.length > 0;
  const me = wallet.me;
  const allowCall = arm?.calls[0] ?? null;
  const parsedLimits = parseLimits(limits.perTrade, limits.daily);
  const afterAllow: Key = kind === "new" ? "fund" : "armed";
  const deployed = Boolean(vault);

  const signingView = (total: number, done: number) => (busy === "Signing" ? <TxWaiting step={done + 1} total={total} /> : busy === "Confirming" ? <TxSending /> : null);
  const allowTotal = arm?.calls.length ?? 1;
  const allowDone = allowTxs.length >= allowTotal && Boolean(arm);
  const inline = useInlineIds();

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
      content: <ExplainContent lead="Your first card needs a vault: a contract you own that holds the ETH the agent trades with." />,
      primary: { label: "Continue", onClick: () => go("limits") },
    },
    limits: {
      key: "limits",
      title: "Set your limits",
      illustration: "charter",
      content: (
        <LimitsContent
          limits={limits}
          setLimits={setLimits}
          note={
            parsedLimits.ok && buyEth !== null && buyEth > parsedLimits.value.perTradeLimit
              ? `This card buys with ${buyEth} ETH, above the per-trade limit, so each trade will wait for your signature.`
              : isSell(request.draft.action)
                ? "A sale counts the ETH it brings against these limits. Sales above the per-trade limit wait for your signature."
                : "Trades above the per-trade limit wait for your signature."
          }
        />
      ),
      primary: { label: "Deploy vault", onClick: () => (parsedLimits.ok ? (go("deploy"), deploy()) : setError(parsedLimits.error)) },
    },
    deploy: {
      key: `deploy-${deployed ? "done" : busy ? "busy" : error ? "error" : "idle"}`,
      title: deployed ? "Vault deployed" : "Deploying your vault",
      content: <DeployContent vault={deployed ? vault : null} busy={Boolean(busy)} error={error} celebrate={celebrate.vault} />,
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
          {requests.map((r) => (
            <p key={r.tokenSymbol} className={cx("text-[17px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]", many && "mt-2 first:mt-0")}>
              {armCopy(r.request, r.tokenSymbol).sentence}
              <TestStockTag symbol={r.tokenSymbol} />
            </p>
          ))}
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
                    {view.perTradeLimit} ETH a trade, {view.dailyCap} a day
                  </span>
                )}
              </dd>
            </div>
          </dl>
          <Disclaimers className="mt-4 text-[12px] leading-[16px] text-[var(--tx-sub)]" />
        </div>
      ),
      primary: busy ? { label: busy, loading: true } : { label: request.suggested ? "Accept and arm" : many ? `Arm ${requests.length} cards` : "Arm card", onClick: () => prepare("armed") },
    },
    allow: {
      key: `allow-${busy ?? (error ? "error" : "review")}`,
      title: `Allow ${symbols}`,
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
            notes={many ? undefined : { token: `${request.draft.action.tokenOut}, ${tokenSymbol}` }}
            txIds={allowTxs}
            note={allowDone ? (many ? "Signed. Your vault allows these stocks." : "Signed. Your vault allows this stock.") : `Your vault only trades stocks you allow. Your wallet signs this call and pays its fee. ${DISCLAIMER_TEST_TOKENS} ${DISCLAIMER_NO_ADVICE}`}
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
          <FundContent fund={fund} setFund={setFund} vault={theVault} payer={me?.accountId ?? null} fundTx={fundTx} onSkip={() => go("armed")} />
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
      title: many ? `${requests.length} cards armed` : `${tokenSymbol} card armed`,
      content: (
        <TxSuccess
          illustration="card-armed"
          text={many ? requests.map((r) => armCopy(r.request, r.tokenSymbol).sentence).join(" ") : copy.sentence}
          eth={fundTx ? Number(parseAmount(fund).ok ? fund : 0) || null : null}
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
      {armed && me?.vault && inline ? (
        <span className="justify-center text-center text-[14px] text-sub">
          Trades from vault <span className="tabular-nums">{shortAddress(me.vault.contractId)}</span>
        </span>
      ) : armed && me?.vault ? (
        <a href={me.vault.url} target="_blank" rel="noreferrer" className="more justify-center rounded text-[14px]">
          Trades from vault <span className="tabular-nums">{shortAddress(me.vault.contractId)}</span> <span aria-hidden="true">›</span>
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
