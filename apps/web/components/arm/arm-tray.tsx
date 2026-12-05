"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Art } from "@/components/art";
import { SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import type { Call, Vault, VaultView } from "@/lib/types";
import { hashscanAccount, hashscanTx, useWallet } from "@/lib/wallet";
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
}: {
  request: ArmRequest;
  tokenSymbol: string;
  armed: boolean;
  /** Why arming is not offered (a mainnet habit); the pill is disabled and the reason shown beside it. */
  disabledReason: string | null;
  pending: PendingArm | null;
  onPending: (p: PendingArm | null) => void;
  onArmed: (cardId: string) => void;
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
  const [limits, setLimits] = useState(() => ({ perTrade: String(request.draft.action.sizeAmount), daily: String(roundUp(request.draft.action.sizeAmount * 3)) }));
  const [vault, setVault] = useState<Vault | null>(null);
  const [view, setView] = useState<VaultView | null | "none">(null);
  const [arm, setArm] = useState<ArmResult | null>(null);
  const [allowTxs, setAllowTxs] = useState<string[]>([]);
  const [fund, setFund] = useState("");
  const [fundTx, setFundTx] = useState<string | null>(null);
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
    setKey(k);
  };

  async function task(label: string, fn: (alive: () => boolean) => Promise<void>) {
    const id = ++run.current;
    setBusy(label);
    setError(null);
    try {
      await fn(() => id === run.current);
    } catch (err) {
      if (id === run.current) setError(err instanceof Error ? err.message : "That did not work.");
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
    onPending(null);
    onArmed(cardId);
    toast({ title: `${tokenSymbol} card armed`, view: theVault ? { href: theVault.url, label: "Vault" } : undefined });
  }

  const signAllow = (after: Key) =>
    task("Signing", async (alive) => {
      if (!arm) throw new Error("Nothing to sign yet.");
      const txIds = [...allowTxs];
      for (const call of arm.calls.slice(txIds.length)) {
        const txId = await wallet.signCall(call);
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
      const txId = await wallet.signCall(depositCall(theVault.contractId, amount.value));
      if (!alive()) return;
      setFundTx(txId);
      toast({ title: `${amount.value} HBAR deposited in your vault`, view: { href: hashscanTx(txId) } });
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

  const content: Record<Key, TrayStep> = {
    connect: {
      key: "connect",
      title: copy.title,
      content: (
        <Lead art="key" artHeight={70}>
          Cards trade from a vault that is yours. Connect your wallet to make one.
        </Lead>
      ),
      primary: { label: "Connect wallet", onClick: openConnect },
    },
    explain: {
      key: "explain",
      title: copy.title,
      content: (
        <div>
          <Lead art="pouch" artHeight={84}>
            Your first card needs a vault: a contract you own that holds the HBAR the agent trades with.
          </Lead>
          <p className="mt-4 text-[14px] leading-[1.4] text-sub">
            The agent cannot go past the limits you set in it. Alter pays the deploy, about 2.1 HBAR.
          </p>
        </div>
      ),
      primary: { label: "Continue", onClick: () => go("limits") },
    },
    limits: {
      key: "limits",
      title: "Set your limits",
      content: (
        <div className="flex flex-col gap-2">
          <AmountField label="Per trade, at most" value={limits.perTrade} onChange={(v) => setLimits((l) => ({ ...l, perTrade: v }))} name="perTrade" />
          <AmountField label="Per day, at most" value={limits.daily} onChange={(v) => setLimits((l) => ({ ...l, daily: v }))} name="daily" />
          <p className="min-h-[38px] pt-1 text-[13px] leading-[1.4] text-sub">
            {parsedLimits.ok && request.draft.action.sizeAmount > parsedLimits.value.perTradeLimit
              ? `This card buys with ${request.draft.action.sizeAmount} HBAR, above the per-trade limit, so each trade will wait for your signature.`
              : "Trades above the per-trade limit wait for your signature."}
          </p>
        </div>
      ),
      primary: { label: "Deploy vault", onClick: () => (parsedLimits.ok ? (go("deploy"), deploy()) : setError(parsedLimits.error)) },
    },
    deploy: {
      key: "deploy",
      title: deployed ? "Vault deployed" : "Deploying your vault",
      content: deployed && vault ? (
        <Lead art="seal" artHeight={74}>
          <span className="block">Your vault is on Hedera testnet.</span>
          <IdLink href={vault.url} id={vault.contractId} />
        </Lead>
      ) : (
        <Lead art="hourglass" artHeight={84}>
          <span className="block">Deploying with your limits on Hedera testnet.</span>
          <span className="mt-1 block text-[13px] text-sub">This takes about 15 seconds.</span>
        </Lead>
      ),
      primary: deployed
        ? busy
          ? { label: busy, disabled: true }
          : { label: "Continue", onClick: () => prepare("fund") }
        : busy
          ? { label: busy, disabled: true }
          : { label: "Try again", onClick: deploy },
    },
    review: {
      key: "review",
      title: copy.title,
      content: (
        <div>
          <p className="text-[16px] leading-[1.4] tracking-[-0.01em] text-ink">{copy.sentence}</p>
          {copy.source ? <p className="mt-2 text-[13px] leading-[1.4] text-sub">{copy.source}</p> : null}
          <dl className="mt-4 flex flex-col">
            <Row label="Vault">{me?.vault ? <IdLink href={me.vault.url} id={me.vault.contractId} /> : null}</Row>
            <Row label="Limits">
              {view === null ? (
                <SkeletonText size={15} width={150} />
              ) : view === "none" ? (
                <span className="text-[15px] text-sub">Could not read them</span>
              ) : (
                <span className="text-[15px] text-ink tabular-nums">
                  {view.perTradeLimit} HBAR a trade, {view.dailyCap} a day
                </span>
              )}
            </Row>
          </dl>
        </div>
      ),
      primary: busy ? { label: busy, disabled: true } : { label: "Arm card", onClick: () => prepare("armed") },
    },
    allow: {
      key: "allow",
      title: `Allow ${tokenSymbol}`,
      content: allowCall ? (
        <div>
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">
            {allowTxs.length >= (arm?.calls.length ?? 1)
              ? "Signed. Your vault allows this token."
              : `Your vault only trades tokens you allow. Your wallet signs this call and pays its fee.`}
          </p>
          <CallReview call={allowCall} from={me?.accountId ?? ""} tokenNote={`${request.draft.action.tokenOut}, ${tokenSymbol}`} txId={allowTxs[0] ?? null} />
        </div>
      ) : (
        <div className="h-[220px]" />
      ),
      primary:
        busy !== null
          ? { label: busy, disabled: true }
          : allowTxs.length >= (arm?.calls.length ?? 1) && arm
            ? { label: "Continue", onClick: () => go(afterAllow) }
            : { label: "Sign", onClick: () => signAllow(afterAllow) },
    },
    fund: {
      key: "fund",
      title: "Fund your vault",
      content: (
        <div>
          <AmountField label="Deposit" value={fund} onChange={setFund} name="deposit" />
          {theVault ? (
            <CallReview
              call={depositCall(theVault.contractId, parseAmount(fund || "0").ok ? fund : "0")}
              from={me?.accountId ?? ""}
              txId={fundTx}
            />
          ) : null}
          <button type="button" className="more mt-3 rounded text-[14px]" onClick={() => go("armed")}>
            Skip for now <span aria-hidden="true">›</span>
          </button>
        </div>
      ),
      primary: busy ? { label: busy, disabled: true } : fundTx ? { label: "Continue", onClick: () => go("armed") } : { label: "Sign deposit", onClick: signFund, disabled: !parseAmount(fund).ok },
    },
    armed: {
      key: "armed",
      title: "Armed",
      content: (
        <Lead art="seal" artHeight={74}>
          <span className="block">{copy.sentence}</span>
          {theVault ? (
            <span className="mt-1.5 block text-[13px] text-sub">
              Trades from vault <IdLink href={theVault.url} id={theVault.contractId} small />
            </span>
          ) : null}
        </Lead>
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <TrayTrigger
        tray={tray}
        disabled={armed || disabledReason !== null}
        radius={20}
        surfaceClassName={armed || disabledReason ? "bg-chip" : "bg-accent group-hover:bg-accent-hi"}
        className={cx("btn", armed || disabledReason ? "text-ink" : "text-on-accent", disabledReason && "opacity-60")}
        data-testid="arm-trigger"
      >
        <TextMorph>{armed ? "Armed" : "Arm card"}</TextMorph>
      </TrayTrigger>
      {disabledReason ? <span className="text-[13px] text-sub">{disabledReason}</span> : null}
      {armed && me?.vault ? (
        <a href={me.vault.url} target="_blank" rel="noreferrer" className="more rounded text-[14px]">
          <span className="font-mono text-[13px]">{me.vault.contractId}</span> <span aria-hidden="true">›</span>
        </a>
      ) : null}
      <Tray tray={tray} steps={flow.map((k) => content[k])} step={step} onBack={back} error={error} />
    </div>
  );
}

function roundUp(n: number): number {
  return Math.ceil(n * 100) / 100;
}

function Lead({ art, artHeight, children }: { art: "key" | "pouch" | "hourglass" | "seal"; artHeight: number; children: ReactNode }) {
  return (
    <div className="flex items-center gap-5 pb-1">
      <Art name={art} height={artHeight} className="flex-none" />
      <div className="min-w-0 text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">{children}</div>
    </div>
  );
}

function IdLink({ href, id, small }: { href: string; id: string; small?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cx("font-mono text-ink underline-offset-2 hover:underline", small ? "text-[13px]" : "text-[14px]")}>
      {id}
    </a>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-6 border-b border-hair py-2 last:border-b-0">
      <dt className="flex-none text-[13px] text-sub">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

/** The exact call the wallet will sign (spec D5): contract, function, every argument, gas, HBAR sent. */
function CallReview({ call, from, tokenNote, txId }: { call: Call; from: string; tokenNote?: string; txId: string | null }) {
  const args: [string, ReactNode][] =
    call.fn === "setTokenAllowed"
      ? [
          ["token", <span key="t" className="font-mono text-[12px] break-all">{String(call.args[0])}{tokenNote ? <span className="text-sub"> ({tokenNote})</span> : null}</span>],
          ["allowed", <span key="a" className="font-mono text-[13px]">{String(call.args[1])}</span>],
        ]
      : call.args.map((a, i) => [`arg ${i + 1}`, <span key={i} className="font-mono text-[13px]">{String(a)}</span>]);
  return (
    <div className="mt-4 rounded-[14px] bg-field px-4 py-1" data-testid="call-review">
      <dl className="flex flex-col">
        <ReviewRow label="Contract">
          <a href={`https://hashscan.io/testnet/contract/${call.contractId}`} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-ink underline-offset-2 hover:underline">
            {call.contractId}
          </a>
        </ReviewRow>
        <ReviewRow label="Function">
          <span className="font-mono text-[13px]">{call.fn}</span>
        </ReviewRow>
        {args.map(([k, v]) => (
          <ReviewRow key={k} label={k}>
            {v}
          </ReviewRow>
        ))}
        <ReviewRow label="HBAR sent">
          <span className="font-mono text-[13px]">{call.payableHbar ?? "0"}</span>
        </ReviewRow>
        <ReviewRow label="Gas limit">
          <span className="font-mono text-[13px]">{call.gas.toLocaleString("en-US")}</span>
        </ReviewRow>
        <ReviewRow label={txId ? "Signed by" : "Signer"}>
          {txId ? (
            <a href={hashscanTx(txId)} target="_blank" rel="noreferrer" className="font-mono text-[12px] break-all text-ink underline-offset-2 hover:underline">
              {txId}
            </a>
          ) : (
            <a href={hashscanAccount(from)} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-ink underline-offset-2 hover:underline">
              {from}
            </a>
          )}
        </ReviewRow>
      </dl>
    </div>
  );
}

function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[34px] items-start justify-between gap-4 border-b border-hair py-[7px] last:border-b-0">
      <dt className="flex-none text-[13px] leading-5 text-sub">{label}</dt>
      <dd className="min-w-0 text-right leading-5 text-ink">{children}</dd>
    </div>
  );
}

function AmountField({ label, value, onChange, name }: { label: string; value: string; onChange: (v: string) => void; name: string }) {
  return (
    <label className="flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
      <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">{label}</span>
      <input
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        className="w-0 min-w-0 flex-1 bg-transparent text-right text-[28px] font-medium tracking-[-0.02em] text-ink tabular-nums outline-none placeholder:text-grey"
      />
      <span className="flex-none text-[15px] text-grey">HBAR</span>
    </label>
  );
}

