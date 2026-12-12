"use client";

import { type ReactNode, useState } from "react";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { shortAddress } from "@/lib/address";
import { describeCall, type ReviewCall } from "@/lib/describe-call";
import { txUrl } from "@/lib/vault-calls";
import { basescanAddress } from "@/lib/wallet/config";
import "@/components/tx/tx.css";

type Notes = { token?: string; minOut?: string; sold?: string };

interface ItemProps {
  call: ReviewCall;
  index?: number;
  total?: number;
  payer?: string | null;
  /** Set once this call is signed. */
  txId?: string | null;
  notes?: Notes;
}

/** The exact values a wallet signature carries (spec D5), one block per call. Simple view folds the raw call away. */
export function CallReview({
  calls,
  payer,
  txIds,
  notes,
  exact: forced,
}: {
  calls: ReviewCall[];
  payer: string | null;
  txIds?: string[];
  notes?: Notes;
  /** Already revealed by the owner (a review's Details), so no toggle of its own. */
  exact?: boolean;
}) {
  const [own, ownToggle] = useExact();
  const exact = forced || own;
  const toggle = forced ? null : ownToggle;
  return (
    <div>
      <ol className="flex flex-col gap-2">
        {calls.map((c, i) => (
          <li key={`${c.fn}-${i}`}>
            <CallBox call={c} index={i} total={calls.length} payer={payer} txId={txIds?.[i] ?? null} notes={notes} exact={exact} />
          </li>
        ))}
      </ol>
      {toggle}
    </div>
  );
}

/** One call on its own, with its own Show the exact call. */
export function CallItem(props: ItemProps) {
  const [exact, toggle] = useExact();
  return (
    <div>
      <CallBox {...props} exact={exact} />
      {toggle}
    </div>
  );
}

function useExact(): [boolean, ReactNode] {
  const advanced = useAdvanced();
  const [open, setOpen] = useState(false);
  const toggle = advanced ? null : (
    <button
      type="button"
      className="mt-2 rounded-md text-[13px] font-medium text-[var(--tx-ink)] underline decoration-[var(--tx-line)] underline-offset-4"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
    >
      {open ? "Hide the exact call" : "Show the exact call"}
    </button>
  );
  return [advanced || open, toggle];
}

function CallBox({ call: c, index = 0, total = 1, payer, txId, notes, exact }: ItemProps & { exact: boolean }) {
  const { rows, signature } = describeCall(c, notes);
  const plain = rows.filter((r) => r.label !== "Gas limit");
  return (
    <div className="rounded-[20px] bg-[var(--tx-tile)] px-5 py-4" data-testid="call-review">
      <p className="text-[15px] leading-[1.35] tracking-[-0.01em] text-[var(--tx-ink)]">
        {total > 1 ? <span className="text-[var(--tx-sub)] tabular-nums">{index + 1}. </span> : null}
        {c.label}
      </p>
      <dl className="mt-2 flex flex-col gap-1">
        {plain.map((r) => (
          <Line key={r.label} label={r.label}>
            <Value mono={r.mono}>{r.value}</Value>
          </Line>
        ))}
        {c.payableEth && c.fn !== "deposit" ? (
          <Line label="Sends">
            <Value>{c.payableEth} ETH</Value>
          </Line>
        ) : null}
        {payer ? (
          <Line label="Fee paid by">
            <Value mono>{shortAddress(payer)}</Value>
          </Line>
        ) : null}
        {txId ? (
          <Line label="Signed">
            <a href={txUrl(txId)} target="_blank" rel="noreferrer" className="font-mono text-[12.5px] break-all text-[var(--tx-ink)] underline-offset-2 hover:underline">
              {txId}
            </a>
          </Line>
        ) : null}
        {exact ? (
          <>
            <Line label="Call">
              <Value mono>{signature}</Value>
            </Line>
            <Line label="Contract">
              <a href={basescanAddress(c.contractId)} target="_blank" rel="noreferrer" className="font-mono text-[12.5px] break-all text-[var(--tx-ink)] underline-offset-2 hover:underline">
                {c.contractId}
              </a>
            </Line>
            <Line label="Gas limit">
              <Value>{c.gas.toLocaleString("en-US")}</Value>
            </Line>
          </>
        ) : null}
      </dl>
    </div>
  );
}

function Value({ mono, children }: { mono?: boolean; children: ReactNode }) {
  return <span className={mono ? "font-mono text-[12.5px] break-all text-[var(--tx-ink)]" : "text-[14px] text-[var(--tx-ink)] tabular-nums"}>{children}</span>;
}

function Line({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-4", className)}>
      <dt className="flex-none text-[13px] text-[var(--tx-sub)]">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
