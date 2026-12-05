"use client";

import { ArrowUpRight } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CallReview } from "@/components/call-review";
import { Illustration, type IllustrationName } from "@/components/illustration";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import type { ReviewCall } from "@/lib/describe-call";
import { useGasPrice, usdText, useUsdRate } from "@/lib/usd";
import { hbarText, txUrl } from "@/lib/vault-calls";
import { fireConfetti } from "./confetti";
import { feeHbar, summarize } from "./summary";
import { CopyId, useInlineIds } from "./inline-ids";
import "./tx.css";

const springIn = { type: "spring", duration: 0.35, bounce: 0 } as const;

/** USD in serif, HBAR beneath in grey; HBAR alone until the rate is known. */
export function Money({ hbar, className, prefix }: { hbar: number; className?: string; prefix?: string }) {
  const rate = useUsdRate();
  return (
    <span className={cx("tx-figure", className)}>
      <span className="tx-serif tx-figure__usd">
        {prefix}
        {rate === null ? `${hbarText(hbar)} HBAR` : usdText(hbar * rate)}
      </span>
      {rate === null ? null : <span className="tx-figure__hbar">{hbarText(hbar)} HBAR</span>}
    </span>
  );
}

function UsdLine({ hbar, usd }: { hbar?: number; usd?: number }) {
  const rate = useUsdRate();
  if (usd !== undefined) return <>{usdText(usd)}</>;
  if (hbar === undefined) return null;
  return (
    <>
      {rate === null ? `${hbarText(hbar)} HBAR` : usdText(hbar * rate)}
      {rate === null ? null : <small>{hbarText(Number(hbar.toPrecision(3)))} HBAR</small>}
    </>
  );
}

export function HashScanLink({ txId, label = "View on HashScan" }: { txId: string; label?: string }) {
  const inline = useInlineIds();
  if (inline) return <CopyId id={txId} className="text-[var(--tx-sub)]" />;
  return (
    <a href={txUrl(txId)} target="_blank" rel="noreferrer" className="tx-link">
      {label}
      <ArrowUpRight weight="bold" aria-hidden="true" />
    </a>
  );
}

/** 1. Review: what you spend, what you get, the fee in USD. The exact call waits behind Details (always open in Advanced). */
export function TxReview({
  calls,
  notes,
  payer,
  txIds,
  note,
  feeUsd,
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
  /** A fixed fee instead of gas times the gas price (a ScheduleSign). */
  feeUsd?: number;
  children?: ReactNode;
}) {
  const advanced = useAdvanced();
  const [open, setOpen] = useState(false);
  const gasPrice = useGasPrice();
  const s = summarize(calls, notes);
  const hero = amountShown ? null : s.spend ? { label: "You spend", hbar: s.spend.hbar } : s.get?.hbar !== undefined ? { label: "You get", hbar: s.get.hbar } : null;
  const fee = feeUsd !== undefined ? { usd: feeUsd } : gasPrice !== null && s.gas > 0 ? { hbar: feeHbar(s.gas, gasPrice) } : null;
  const shown = advanced || open;
  return (
    <div className="flex flex-col gap-5">
      {note ? <div className="text-[15px] leading-[1.4] text-[var(--tx-sub)]">{note}</div> : null}
      {hero ? (
        <div>
          <p className="text-[14px] text-[var(--tx-sub)]">{hero.label}</p>
          <Money hbar={hero.hbar} className="mt-1" />
        </div>
      ) : null}
      <dl className="tx-rows">
        {s.spend && !amountShown && hero?.label !== "You spend" ? (
          <div className="tx-row">
            <dt>You spend</dt>
            <dd>
              <UsdLine hbar={s.spend.hbar} />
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

/** HashPack's mark, white on a black circle. */
export function HashPackMark({ className }: { className?: string }) {
  return (
    <span className={cx("tx-hashpack", className)} aria-hidden="true">
      <svg viewBox="0 0 15 16" fill="#fff">
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M6.22002 9.3182C5.59862 9.19837 5.0077 8.99293 4.46003 8.71464C3.73417 8.34581 3.08427 7.84903 2.54003 7.25399C1.44691 6.05883 0.780029 4.46728 0.780029 2.71997C0.780029 1.21775 1.99781 -3.05176e-05 3.50003 -3.05176e-05C5.00224 -3.05176e-05 6.22002 1.21775 6.22002 2.71997V7.51323C6.62836 7.62199 7.05742 7.67996 7.50002 7.67996C7.94262 7.67996 8.37168 7.62199 8.78002 7.51323V2.71997C8.78002 1.21775 9.99781 -3.05176e-05 11.5 -3.05176e-05C13.0022 -3.05176e-05 14.22 1.21775 14.22 2.71997C14.22 4.34368 13.6441 5.8329 12.6855 6.99451C12.6125 7.08293 12.5373 7.16945 12.46 7.25399C11.9158 7.84903 11.2659 8.34581 10.54 8.71464C10.0142 8.98181 9.44856 9.18184 8.85434 9.30344C8.82961 9.30849 8.80484 9.31342 8.78002 9.3182C8.36565 9.39812 7.93772 9.43996 7.50002 9.43996C7.06232 9.43996 6.6344 9.39812 6.22002 9.3182ZM12.46 2.71997C12.46 4.31378 11.7083 5.73201 10.54 6.63944V2.71997C10.54 2.18977 10.9698 1.75997 11.5 1.75997C12.0302 1.75997 12.46 2.18977 12.46 2.71997ZM4.46003 6.63944V2.71997C4.46003 2.18977 4.03022 1.75997 3.50003 1.75997C2.96983 1.75997 2.54003 2.18977 2.54003 2.71997C2.54003 4.31378 3.29177 5.73201 4.46003 6.63944Z"
        />
        <path d="M2.54003 13.28V9.59887C1.87424 9.11797 1.28105 8.54278 0.780029 7.89288V13.28C0.780029 14.7822 1.99781 16 3.50003 16C5.00224 16 6.22002 14.7822 6.22002 13.28V12.8807C6.63934 12.933 7.06654 12.9599 7.50002 12.9599C7.93351 12.9599 8.3607 12.933 8.78002 12.8807V13.28C8.78002 14.7822 9.99781 16 11.5 16C13.0022 16 14.22 14.7822 14.22 13.28V7.89288C13.719 8.54278 13.1258 9.11797 12.46 9.59887V13.28C12.46 13.8102 12.0302 14.24 11.5 14.24C10.9698 14.24 10.54 13.8102 10.54 13.28V10.6388C9.59631 11.0013 8.57137 11.1999 7.50002 11.1999C6.42868 11.1999 5.40373 11.0012 4.46003 10.6387V13.28C4.46003 13.8102 4.03022 14.24 3.50003 14.24C2.96983 14.24 2.54003 13.8102 2.54003 13.28Z" />
      </svg>
    </span>
  );
}

/** 2. Waiting for wallet: HashPack's mark in a turning ring. */
export function TxWaiting({ step, total, stalled, onCancel }: { step?: number; total?: number; stalled?: boolean; onCancel?: () => void }) {
  return (
    <div className="tx-state" aria-live="polite">
      <span className="tx-ring">
        <svg className="tx-ring__arc" viewBox="0 0 88 88" fill="none" aria-hidden="true">
          <circle cx="44" cy="44" r="42.5" stroke="var(--tx-line)" strokeWidth="2" />
          <path d="M44 1.5a42.5 42.5 0 0 1 42.5 42.5" stroke="var(--tx-ink)" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <Illustration name="wallet-wait" size={112} eager />
        <HashPackMark className="tx-ring__badge" />
      </span>
      <p className="tx-state__title">Confirm in HashPack</p>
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

/** 3. Sending: a progress line while Hedera confirms. */
export function TxSending({ text = "Waiting for Hedera to confirm. A few seconds." }: { text?: string }) {
  return (
    <div className="tx-state" aria-live="polite">
      <Illustration name="sending" size={120} eager />
      <p className="tx-state__title">Sending to Hedera</p>
      <p className="tx-state__text">{text}</p>
      <span className="tx-progress" role="progressbar" aria-label="Sending to Hedera" />
    </div>
  );
}

/** 4. Success: a lime check, the amount in serif, the HashScan link. Confetti only for first-time moments.
 *  Leave `title` out inside a tray whose header already says it, so it is said once. */
export function TxSuccess({
  title,
  text,
  hbar,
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
  hbar?: number | null;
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
      {hbar ? (
        <>
          <p className="tx-serif tx-amount">{rate === null ? `${hbarText(hbar)} HBAR` : usdText(hbar * rate)}</p>
          {rate === null ? null : <p className="tx-figure__hbar">{hbarText(hbar)} HBAR</p>}
        </>
      ) : null}
      {title ? <p className="tx-state__title">{title}</p> : null}
      {text ? <p className="tx-state__text">{text}</p> : null}
      {txIds.length ? (
        <div className="mt-4 flex flex-col items-center gap-2">
          {txIds.map((tx, i) => (
            <HashScanLink key={tx} txId={tx} label={txIds.length > 1 ? `View call ${i + 1} on HashScan` : undefined} />
          ))}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** 5. Error: a red cross and the plain reason, with the failed transaction when it reached Hedera. */
export function TxError({ reason, txId, note, title = "That didn't go through", children }: { reason: string; txId?: string | null; note?: ReactNode; title?: string; children?: ReactNode }) {
  return (
    <div className="tx-state" role="alert">
      <Illustration name="error" size={120} eager />
      <p className="tx-state__title">{title}</p>
      <p className="tx-state__text">{reason}</p>
      {note ? <p className="tx-state__text">{note}</p> : null}
      {txId ? (
        <div className="mt-4">
          <HashScanLink txId={txId} />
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
