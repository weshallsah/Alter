"use client";

import { ArrowUpRight } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CallReview } from "@/components/call-review";
import { Illustration, type IllustrationName } from "@/components/illustration";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import type { ReviewCall } from "@/lib/describe-call";
import { useGasPrice } from "@/lib/gas";
import { usdText, useUsdRate } from "@/lib/usd";
import { ethText, txUrl } from "@/lib/vault-calls";
import { fireConfetti } from "./confetti";
import { feeEth, summarize } from "./summary";
import { CopyId, useInlineIds } from "./inline-ids";
import "./tx.css";

const springIn = { type: "spring", duration: 0.35, bounce: 0 } as const;

/** USD in serif, ETH beneath in grey; ETH alone until the rate is known. */
export function Money({ eth, className, prefix }: { eth: number; className?: string; prefix?: string }) {
  const rate = useUsdRate();
  return (
    <span className={cx("tx-figure", className)}>
      <span className="tx-serif tx-figure__usd">
        {prefix}
        {rate === null ? `${ethText(eth)} ETH` : usdText(eth * rate)}
      </span>
      {rate === null ? null : <span className="tx-figure__eth">{ethText(eth)} ETH</span>}
    </span>
  );
}

function UsdLine({ eth, usd }: { eth?: number; usd?: number }) {
  const rate = useUsdRate();
  if (usd !== undefined) return <>{usdText(usd)}</>;
  if (eth === undefined) return null;
  return (
    <>
      {rate === null ? `${ethText(eth)} ETH` : usdText(eth * rate)}
      {rate === null ? null : <small>{ethText(Number(eth.toPrecision(3)))} ETH</small>}
    </>
  );
}

export function BasescanLink({ txId, label = "View on Basescan" }: { txId: string; label?: string }) {
  const inline = useInlineIds();
  if (inline) return <CopyId id={txId} className="text-[var(--tx-sub)]" />;
  return (
    <a href={txUrl(txId)} target="_blank" rel="noreferrer" className="tx-link">
      {label}
      <ArrowUpRight weight="bold" aria-hidden="true" />
    </a>
  );
}

/** 1. Review: what you spend, what you get, the fee. The exact call waits behind Details (always open in Advanced). */
export function TxReview({
  calls,
  notes,
  payer,
  txIds,
  note,
  amountShown,
  children,
}: {
  calls: ReviewCall[];
  /** The owner already shows what you spend (the Approvals tile), so the review doesn't repeat it. */
  amountShown?: boolean;
  notes?: { token?: string; minOut?: string; sold?: string };
  payer?: string | null;
  txIds?: string[];
  note?: ReactNode;
  children?: ReactNode;
}) {
  const advanced = useAdvanced();
  const [open, setOpen] = useState(false);
  const gasPrice = useGasPrice();
  const s = summarize(calls, notes);
  const hero = amountShown ? null : s.spend ? { label: "You spend", eth: s.spend.eth } : s.get?.eth !== undefined ? { label: "You get", eth: s.get.eth } : null;
  const fee = gasPrice !== null && s.gas > 0 ? { eth: feeEth(s.gas, gasPrice) } : null;
  const shown = advanced || open;
  return (
    <div className="flex flex-col gap-5">
      {note ? <div className="text-[15px] leading-[1.4] text-[var(--tx-sub)]">{note}</div> : null}
      {hero ? (
        <div>
          <p className="text-[14px] text-[var(--tx-sub)]">{hero.label}</p>
          <Money eth={hero.eth} className="mt-1" />
        </div>
      ) : null}
      <dl className="tx-rows">
        {s.spend && !amountShown && hero?.label !== "You spend" ? (
          <div className="tx-row">
            <dt>You spend</dt>
            <dd>
              <UsdLine eth={s.spend.eth} />
            </dd>
          </div>
        ) : null}
        {s.spend ? (
          <div className="tx-row">
            <dt>Paid from</dt>
            <dd>{s.spend.from === "From your vault" ? "Your vault" : "Your account"}</dd>
          </div>
        ) : null}
        {s.sell ? (
          <>
            <div className="tx-row">
              <dt>You sell</dt>
              <dd>{s.sell.text}</dd>
            </div>
            <div className="tx-row">
              <dt>Sold from</dt>
              <dd>Your vault</dd>
            </div>
          </>
        ) : null}
        {s.get ? (
          <div className="tx-row">
            <dt>{s.get.atLeast ? "You get at least" : "You get"}</dt>
            <dd>{s.get.text}</dd>
          </div>
        ) : null}
        {s.changes.map((c, i) => (
          <div className="tx-row" key={`${c}-${i}`}>
            <dt>{i === 0 ? (s.changes.length > 1 ? "Changes" : "Change") : ""}</dt>
            <dd>{c}</dd>
          </div>
        ))}
        <div className="tx-row">
          <dt>Network fee</dt>
          <dd>{fee ? <UsdLine {...fee} /> : <span className="text-[var(--tx-sub)]">Reading</span>}</dd>
        </div>
      </dl>
      {children}
      <div>
        {advanced ? null : (
          <button type="button" className="tx-link !text-[14px]" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide details" : "Details"}
          </button>
        )}
        {shown ? (
          <div className={advanced ? "" : "mt-3"}>
            <CallReview calls={calls} payer={payer ?? null} txIds={txIds} notes={notes} exact />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 2. Waiting for wallet: the wallet illustration in a turning ring. */
export function TxWaiting({ step, total, stalled, onCancel }: { step?: number; total?: number; stalled?: boolean; onCancel?: () => void }) {
  return (
    <div className="tx-state" aria-live="polite">
      <span className="tx-ring">
        <svg className="tx-ring__arc" viewBox="0 0 88 88" fill="none" aria-hidden="true">
          <circle cx="44" cy="44" r="42.5" stroke="var(--tx-line)" strokeWidth="2" />
          <path d="M44 1.5a42.5 42.5 0 0 1 42.5 42.5" stroke="var(--tx-ink)" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <Illustration name="wallet-wait" size={112} eager />
      </span>
      <p className="tx-state__title">Confirm in your wallet</p>
      <p className="tx-state__text">{stalled ? "Your wallet hasn't answered. Check it, or cancel." : "Your wallet shows the exact call. Approve it there."}</p>
      {total && total > 1 ? (
        <span className="tx-state__step">
          Step {Math.min(step ?? 1, total)} of {total}
        </span>
      ) : null}
      {stalled && onCancel ? (
        <button type="button" className="tx-link mt-3" onClick={onCancel}>
          Cancel
        </button>
      ) : null}
    </div>
  );
}

/** 3. Sending: a progress line while Base Sepolia confirms. */
export function TxSending({ text = "Waiting for the network to confirm. A few seconds." }: { text?: string }) {
  return (
    <div className="tx-state" aria-live="polite">
      <Illustration name="sending" size={120} eager />
      <p className="tx-state__title">Sending to Base Sepolia</p>
      <p className="tx-state__text">{text}</p>
      <span className="tx-progress" role="progressbar" aria-label="Sending to Base Sepolia" />
    </div>
  );
}

/** 4. Success: a lime check, the amount in serif, the Basescan link. Confetti only for first-time moments.
 *  Leave `title` out inside a tray whose header already says it, so it is said once. */
export function TxSuccess({
  title,
  text,
  eth,
  txIds = [],
  confetti,
  illustration = "success",
  children,
}: {
  /** vault-created and card-armed for those first moments; success otherwise. */
  illustration?: IllustrationName;
  title?: string;
  text?: ReactNode;
  /** The amount that moved; left out for changes that move none. */
  eth?: number | null;
  txIds?: string[];
  confetti?: boolean;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fired = useRef(false);
  useEffect(() => {
    if (!confetti || fired.current) return;
    fired.current = true;
    void fireConfetti(canvas.current);
  }, [confetti]);
  const rate = useUsdRate();
  return (
    <div className="tx-state" role="status">
      {confetti ? <canvas ref={canvas} className="tx-confetti" aria-hidden="true" data-testid="tx-confetti" /> : null}
      <Illustration name={illustration} size={120} eager />
      <span className="sr-only">Done.</span>
      {eth ? (
        <>
          <p className="tx-serif tx-amount">{rate === null ? `${ethText(eth)} ETH` : usdText(eth * rate)}</p>
          {rate === null ? null : <p className="tx-figure__eth">{ethText(eth)} ETH</p>}
        </>
      ) : null}
      {title ? <p className="tx-state__title">{title}</p> : null}
      {text ? <p className="tx-state__text">{text}</p> : null}
      {txIds.length ? (
        <div className="mt-4 flex w-full min-w-0 flex-col items-center gap-2">
          {txIds.map((tx, i) => (
            <BasescanLink key={tx} txId={tx} label={txIds.length > 1 ? `View call ${i + 1} on Basescan` : undefined} />
          ))}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** 5. Error: a red cross and the plain reason, with the failed transaction when it reached Base Sepolia. */
export function TxError({ reason, txId, note, title = "That didn't go through", children }: { reason: string; txId?: string | null; note?: ReactNode; title?: string; children?: ReactNode }) {
  return (
    <div className="tx-state" role="alert">
      <Illustration name="error" size={120} eager />
      <p className="tx-state__title">{title}</p>
      <p className="tx-state__text">{reason}</p>
      {note ? <p className="tx-state__text">{note}</p> : null}
      {txId ? (
        <div className="mt-4">
          <BasescanLink txId={txId} />
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** Crossfades between states in place. */
export function TxSwap({ state, children, className }: { state: string; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={state}
        className={className}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.18, ease: "easeOut" } }}
        exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeOut" } }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
