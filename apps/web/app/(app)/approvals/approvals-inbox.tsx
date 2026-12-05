"use client";

import { ShieldCheck, ShieldWarning } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { HoldButton } from "@/components/hold-button";
import { PlaceState } from "@/components/place";
import { useToast } from "@/components/toast";
import { claimFirst, HashScanLink, Money, SCHEDULE_SIGN_USD, TxError, TxReview, TxSending, TxSuccess, TxSwap, TxWaiting, useStalled } from "@/components/tx";
import { Button } from "@/components/ui/button";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { api } from "@/lib/client";
import { flyToPlace } from "@/lib/fly-to-place";
import { readSession, useNow, writeSession } from "@/lib/hooks";
import { exitFast, spring } from "@/lib/motion";
import type { ReviewCall } from "@/lib/describe-call";
import type { ApprovalRow, Vault } from "@/lib/types";
import { hbarText, tokensText, txUrl } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import { plainWalletError, txIdOf } from "@/lib/wallet/errors";
import "@/components/tx/tx.css";

/** A schedule made without an explicit expiry lapses 30 minutes after creation (packages/chain schedule.ts). */
const SCHEDULE_LIFE_MS = 30 * 60_000;

/** Every answer names the schedule it checked, so a check never vouches for a different schedule. */
type ScheduleState = { scheduleId: string | null } & (
  | { state: "loading" }
  | { state: "ok"; call: ReviewCall; notes: { token: string; minOut: string; sold?: string } }
  | { state: "refused"; problems: string[] }
  | { state: "unread"; message: string }
);

const REFUSAL = "This request doesn't match what Alter showed you, so it can't be signed.";

/** Reads the schedule from Hedera and checks it is the ownerSwap or ownerSell the ask shows, before anything can be signed. */
function useScheduleCheck(a: ApprovalRow, vault: Vault | null, token: string): [ScheduleState, () => void] {
  const [check, setCheck] = useState<ScheduleState>({ scheduleId: null, state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const vaultId = vault?.contractId ?? null;
  const vaultAddress = vault?.address ?? null;
  const owner = vault?.ownerAccountId ?? null;
  useEffect(() => {
    if (!a.scheduleId || !vaultId || !vaultAddress || !owner) return;
    const scheduleId = a.scheduleId;
    let alive = true;
    setCheck({ scheduleId, state: "loading" });
    (async (): Promise<ScheduleState> => {
      const m = await import("@/lib/schedule-check");
      const schedule = await m.fetchSchedule(scheduleId);
      const decoded = m.decodeSchedule(schedule.transaction_body);
      const minAmountOut = a.minAmountOut && /^\d+$/.test(a.minAmountOut) ? BigInt(a.minAmountOut) : null;
      const decimals = await m.fetchDecimals(a.intent.tokenOut);
      const sell = a.intent.side === "sell";
      // A sale is checked in token units, so its size can only be matched once the token's decimals are known.
      const amountIn = sell
        ? decimals === null || a.intent.tokenAmount == null ? null : m.toUnits(a.intent.tokenAmount, decimals)
        : m.toTinybar(a.intent.amountIn);
      const problems = m.checkSchedule(decoded, {
        vault: { contractId: vaultId, address: vaultAddress },
        owner,
        tokenOut: a.intent.tokenOut,
        ...(sell ? { side: "sell" as const } : {}),
        amountIn,
        minAmountOut,
      }, schedule);
      if (problems.length) return { scheduleId, state: "refused", problems };
      const min = decoded.minAmountOut!;
      return {
        scheduleId,
        state: "ok",
        call: {
          label: sell
            ? `Sell ${tokensText(a.intent.tokenAmount ?? 0)} ${token} from your vault for about ${hbarText(a.intent.amountIn)} HBAR`
            : `Buy ${token} with ${hbarText(a.intent.amountIn)} HBAR from your vault`,
          contractId: decoded.contractNum ?? vaultId,
          fn: sell ? "ownerSell" : "ownerSwap",
          args: [decoded.tokenOut!, decoded.amountIn!.toString(), min.toString()],
          gas: decoded.gas,
        },
        notes: sell
          ? { token, minOut: `${m.unitsText(min, 8)} HBAR`, sold: `${tokensText(a.intent.tokenAmount ?? 0)} ${token}` }
          : { token, minOut: decimals === null ? `${min} of the smallest unit` : `${m.unitsText(min, decimals)} ${token}` },
      };
    })().then(
      (next) => alive && setCheck(next),
      (err: unknown) => alive && setCheck({ scheduleId, state: "unread", message: err instanceof Error ? err.message : "Could not read the schedule." }),
    );
    return () => {
      alive = false;
    };
  }, [a.scheduleId, a.minAmountOut, a.intent.tokenOut, a.intent.amountIn, a.intent.side, a.intent.tokenAmount, vaultId, vaultAddress, owner, token, attempt]);
  const current: ScheduleState = check.scheduleId === a.scheduleId ? check : { scheduleId: a.scheduleId, state: "loading" };
  return [current, () => setAttempt((n) => n + 1)];
}

export function ApprovalsInbox() {
  const vault = useVaultState();
  const now = useNow(15_000);

  if (!vault.checked) return <InboxSkeleton />;
  if (!vault.signedIn) return <PlaceState illustration="welcome" title="Connect a wallet to see what waits for your signature." action={<ConnectTray />} />;
  if (!vault.hasVault || (vault.pending && vault.pending.length === 0)) {
    return (
      <PlaceState
        illustration="ask"
        title="Nothing waits for you."
        hint="A trade over your per-trade limit waits here until you sign it or it expires."
      />
    );
  }
  if (!vault.pending && vault.pendingError) {
    return (
      <PlaceState
        illustration="error"
        title="Alter couldn't load what waits for your signature."
        hint={vault.pendingError}
        action={
          <button type="button" className="pill pill-primary" onClick={() => void vault.refresh()}>
            Try again
          </button>
        }
      />
    );
  }
  if (!vault.pending) return <InboxSkeleton />;

  return (
    <ul aria-label="Waiting for your signature" className="flex flex-col gap-4">
      <AnimatePresence initial={false} mode="popLayout">
        {vault.pending.map((a) => (
          <ApprovalItem key={a.id} approval={a} now={now} limit={vault.view?.perTradeLimit ?? null} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

type Stage = "idle" | "waiting" | "sending" | "success" | "error";

/** One ask: the schedule checked against Hedera, hold to sign, decline. `narrow` keeps one column, for the chat panel. */
export function ApprovalItem({ approval: a, now, limit, narrow }: { approval: ApprovalRow; now: number; limit: number | null; narrow?: boolean }) {
  const sm = (c: string) => (narrow ? "" : c);
  const wallet = useWallet();
  const vault = useVaultState();
  const toast = useToast();
  const ref = useRef<HTMLLIElement>(null);
  const reduce = useReducedMotion();
  const advanced = useAdvanced();
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedTx, setFailedTx] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  // A ScheduleSign that landed but Alter didn't record: kept so a retry only saves, never signs twice.
  const signedKey = `alter.approval-signed:${a.id}`;
  const [signedTxId, setSignedTxId] = useState<string | null>(() => readSession<string>(signedKey));
  const [saving, setSaving] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [celebrate, setCelebrate] = useState(false);
  const stalled = useStalled(stage === "waiting" && wallet.status === "signing");

  const token = a.intent.tokenOutSymbol ?? a.intent.tokenOut;
  const sell = a.intent.side === "sell";
  const verb = sell ? "sell" : "buy";
  const what = sell
    ? `sell ${tokensText(a.intent.tokenAmount ?? 0)} ${token} for about ${hbarText(a.intent.amountIn)} HBAR`
    : `buy ${token} with ${hbarText(a.intent.amountIn)} HBAR`;
  const leftMs = Date.parse(a.createdAt) + SCHEDULE_LIFE_MS - now;
  const expired = leftMs <= 0;
  const busy = rejecting || gone || saving;
  const [check, recheck] = useScheduleCheck(a, wallet.me?.vault ?? null, token);

  function leave(label: string) {
    setGone(true);
    if (ref.current) flyToPlace(ref.current, "/activity", label);
    vault.dropPending(a.id);
  }

  async function sign() {
    const scheduleId = a.scheduleId;
    if (!scheduleId) throw new Error("This ask has no scheduled transaction.");
    if (check.state !== "ok" || check.scheduleId !== scheduleId) throw new Error(REFUSAL);
    if (signedTxId) return save(signedTxId);
    setError(null);
    setFailedTx(null);
    setStage("waiting");
    let txId: string;
    try {
      txId = await wallet.signSchedule(scheduleId, { onLate: (late) => keep(late) });
    } catch (err) {
      const words = plainWalletError(err);
      const failed = txIdOf(err);
      setError(words);
      setFailedTx(failed ?? null);
      setStage("error");
      toast({ title: words, tone: "error", view: failed ? { href: txUrl(failed) } : undefined });
      throw err;
    }
    await keep(txId);
  }

  async function keep(txId: string) {
    writeSession(signedKey, txId);
    setSignedTxId(txId);
    await save(txId);
  }

  /** Tells Alter about a ScheduleSign the wallet sent. Never asks the wallet again. */
  async function save(txId: string) {
    setError(null);
    setSaving(true);
    setStage("sending");
    try {
      await api(`/approvals/${a.id}`, "POST", { approved: true, txId });
    } catch (err) {
      const words = `Signed on Hedera, but Alter could not record it: ${(err as Error).message}`;
      setError(words);
      setStage("error");
      toast({ title: words, tone: "error", view: { href: txUrl(txId) } });
      setSaving(false);
      return;
    }
    writeSession(signedKey, null);
    setCelebrate(claimFirst(wallet.me?.accountId, "trade"));
    setStage("success");
    toast({ title: `Signed. The ${token} ${verb} runs when Hedera executes it.`, view: { href: txUrl(txId) } });
    // A beat on the success state before the item leaves for the Log.
    await new Promise((r) => setTimeout(r, 1400));
    leave("Asked, you signed");
  }

  async function reject() {
    setRejecting(true);
    setError(null);
    try {
      await api(`/approvals/${a.id}`, "POST", { approved: false });
      toast({ title: `Declined. Alter won't ${verb} ${token}.` });
      leave("Asked, you rejected");
    } catch (err) {
      setError((err as Error).message);
      setRejecting(false);
    }
  }

  const checked = check.state === "ok" && check.scheduleId === a.scheduleId;

  return (
    <motion.li
      ref={ref}
      layout
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      animate={{ opacity: gone ? 0 : 1, scale: 1, transition: gone ? { duration: 0.12 } : spring }}
      exit={{ opacity: 0, transition: exitFast }}
      data-approval={a.id}
      className={cx("tx-ask", narrow && "!p-5")}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[15px] font-medium">
            {sell ? "Sell" : "Buy"} {token}
          </p>
          <Money hbar={a.intent.amountIn} className="mt-2" />
          {sell ? <p className="tx-sub mt-1 text-[13px] leading-[18px] tabular-nums">{`${tokensText(a.intent.tokenAmount ?? 0)} ${token}, for about this much`}</p> : null}
        </div>
        <span className={expired ? "tx-chip flex-none tx-ask-danger" : "tx-chip flex-none"}>
          {expired ? "Expired" : `Expires in ${Math.max(1, Math.ceil(leftMs / 60_000))} min`}
        </span>
      </div>
      <p className="tx-sub mt-4 text-[15px] leading-[1.4]">
        {`From your ${token} card · over your ${limit !== null ? `${hbarText(limit)} HBAR` : "per-trade"} limit`}
        {advanced && a.scheduleId ? (
          <>
            {" · schedule "}
            {narrow ? (
              <span className="font-mono text-[13px]">{a.scheduleId}</span>
            ) : (
              <a href={a.scheduleUrl ?? undefined} target="_blank" rel="noreferrer" className="font-mono text-[13px] underline-offset-4 hover:underline">
                {a.scheduleId}
              </a>
            )}
          </>
        ) : null}
      </p>

      <TxSwap state={stage === "idle" || (stage === "error" && !error) ? "idle" : stage} className="mt-5">
        {stage === "waiting" ? (
          <TxWaiting stalled={stalled} onCancel={wallet.cancelSigning} />
        ) : stage === "sending" ? (
          <TxSending text={`Saving your signature with Alter. Hedera runs the ${verb} once it has it.`} />
        ) : stage === "success" ? (
          <TxSuccess title={`The ${token} ${verb} is signed`} text="Hedera runs it from your vault." hbar={a.intent.amountIn} txIds={signedTxId ? [signedTxId] : []} confetti={celebrate} />
        ) : stage === "error" && error ? (
          <TxError reason={error} txId={signedTxId ?? failedTx}>
            <div className={cx("mt-5 flex w-full flex-col gap-2", sm("sm:flex-row sm:justify-center"))}>
              {signedTxId ? (
                <Button size="lg" loading={saving || gone} onClick={() => void save(signedTxId)} className={sm("sm:min-w-[200px]")}>
                  Save again
                </Button>
              ) : (
                <Button
                  size="lg"
                  onClick={() => {
                    setError(null);
                    setStage("idle");
                  }}
                  className={sm("sm:min-w-[200px]")}
                >
                  Try again
                </Button>
              )}
            </div>
          </TxError>
        ) : (
          <div>
            {a.scheduleId ? <ScheduleReview check={check} payer={wallet.me?.accountId ?? null} onRetry={recheck} /> : null}
            <div className={cx("mt-5 flex flex-col gap-2", sm("sm:flex-row sm:items-center"))}>
              {signedTxId ? (
                <>
                  <Button size="lg" loading={saving || gone} onClick={() => void save(signedTxId)} className={sm("sm:min-w-[200px]")}>
                    Save again
                  </Button>
                  <div className="flex justify-center px-3">
                    <HashScanLink txId={signedTxId} label="View" />
                  </div>
                </>
              ) : (
                <>
                  <HoldButton
                    label="Hold to sign"
                    busyLabel="Signing"
                    doneLabel="Signed"
                    description={`Press and hold to sign schedule ${a.scheduleId ?? ""}: ${what}.`}
                    disabled={expired || busy || !a.scheduleId || !checked}
                    onComplete={sign}
                    className={sm("sm:min-w-[220px]")}
                  />
                  <Button variant="secondary" size="lg" loading={rejecting} disabled={busy && !rejecting} onClick={() => void reject()}>
                    Decline
                  </Button>
                </>
              )}
            </div>
            <p aria-live="polite" className="mt-2 min-h-[18px] text-[13px] leading-[18px] tx-ask-danger">
              {stage === "idle" ? (error ?? "") : ""}
            </p>
          </div>
        )}
      </TxSwap>
    </motion.li>
  );
}

function ScheduleReview({ check, payer, onRetry }: { check: ScheduleState; payer: string | null; onRetry: () => void }) {
  if (check.state === "ok") {
    return (
      <div className="flex flex-col gap-3">
        <p className="tx-checked">
          <ShieldCheck weight="fill" aria-hidden="true" />
          Checked against Hedera
        </p>
        <TxReview calls={[check.call]} payer={payer} notes={check.notes} note={check.call.label} feeUsd={SCHEDULE_SIGN_USD} amountShown />
      </div>
    );
  }
  if (check.state === "loading") {
    return (
      <Loading label="Reading the schedule from Hedera" className="flex flex-col gap-3">
        <Skeleton width={170} height={14} />
        <Skeleton height={124} radius={20} />
      </Loading>
    );
  }
  if (check.state === "refused") {
    return (
      <div role="alert" className="flex flex-col gap-2 tx-ask-panel">
        <p className="tx-checked tx-ask-danger">
          <ShieldWarning weight="fill" aria-hidden="true" />
          Checked against Hedera
        </p>
        <p className="text-[15px] leading-[1.4] font-medium">{REFUSAL}</p>
        <p className="tx-sub text-[13px] leading-[1.4]">{check.problems.join(" ")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1 tx-ask-panel">
      <p className="text-[15px] leading-[1.4]">Alter couldn't read this request from Hedera, so it can't be signed yet.</p>
      <p className="tx-sub text-[13px] leading-[1.4]">{check.message}</p>
      <button type="button" className="tx-link mt-1 self-start !text-[13px]" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function InboxSkeleton() {
  return (
    <Loading label="Loading approvals" className="flex flex-col gap-4">
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="rounded-[28px] bg-[var(--tx-tile)] p-7">
          <div className="flex items-start justify-between">
            <div className="flex flex-col gap-3">
              <Skeleton width={90} height={14} />
              <Skeleton width={160} height={40} radius={10} />
            </div>
            <Skeleton width={130} height={32} radius={999} />
          </div>
          <Skeleton className="mt-5" width="60%" height={14} />
          <div className="mt-6 flex gap-2">
            <Skeleton width={220} height={56} radius={999} />
            <Skeleton width={120} height={56} radius={999} />
          </div>
        </div>
      ))}
    </Loading>
  );
}
