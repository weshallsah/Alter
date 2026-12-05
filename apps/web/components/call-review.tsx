"use client";

import { type ReactNode, useState } from "react";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import type { Call } from "@/lib/types";

/** The exact values a wallet signature carries (spec D5), one block per call. Simple view folds the raw call away. */
export function CallReview({ calls, payer }: { calls: Call[]; payer: string | null }) {
  const advanced = useAdvanced();
  const [open, setOpen] = useState(false);
  const shown = advanced || open;
  return (
    <div>
      <ol className="flex flex-col gap-2">
        {calls.map((c, i) => (
          <li key={`${c.fn}-${i}`} className="rounded-[14px] bg-field px-4 py-3">
            <p className="text-[15px] leading-[1.35] tracking-[-0.01em] text-ink">
              {calls.length > 1 ? <span className="text-sub tabular-nums">{i + 1}. </span> : null}
              {c.label}
            </p>
            <dl className="mt-2 flex flex-col gap-1">
              <div className={cx("grid transition-[grid-template-rows,opacity] duration-200 ease-out", shown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")} aria-hidden={!shown}>
                <div className="flex min-h-0 flex-col gap-1 overflow-hidden">
                  <Line label="Call">
                    <span className="font-mono text-[12.5px] break-all text-ink">
                      {c.fn}({c.args.map(String).join(", ")})
                    </span>
                  </Line>
                  <Line label="Contract">
                    <span className="font-mono text-[12.5px] text-ink">{c.contractId}</span>
                  </Line>
                  <Line label="Gas limit">
                    <span className="text-[14px] text-ink tabular-nums">{c.gas.toLocaleString("en-US")}</span>
                  </Line>
                </div>
              </div>
              {c.payableHbar ? (
                <Line label="Sends">
                  <span className="text-[14px] text-ink tabular-nums">{c.payableHbar} HBAR</span>
                </Line>
              ) : null}
              {payer ? (
                <Line label="Fee paid by">
                  <span className="font-mono text-[12.5px] text-ink">{payer}</span>
                </Line>
              ) : null}
            </dl>
          </li>
        ))}
      </ol>
      {advanced ? null : (
        <button type="button" className="more mt-2 text-[13px]" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Hide the exact call" : "Show the exact call"}
        </button>
      )}
    </div>
  );
}

function Line({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-4", className)}>
      <dt className="flex-none text-[13px] text-sub">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
