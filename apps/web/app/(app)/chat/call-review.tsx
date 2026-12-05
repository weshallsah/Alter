import type { Call } from "@/lib/types";
import { describeCall } from "./chat-lib";

const contractUrl = (id: string) => `https://hashscan.io/testnet/contract/${id}`;

/** One contract call exactly as the wallet will sign it (spec D5): plain words, then every value. */
export function CallReview({ call, index, total }: { call: Call; index?: number; total?: number }) {
  const { rows, signature } = describeCall(call);
  return (
    <div className="rounded-[16px] bg-field px-4 py-3">
      <p className="text-[15px] leading-[1.35] tracking-[-0.01em] text-ink">
        {total && total > 1 ? <span className="text-sub">{(index ?? 0) + 1} of {total} · </span> : null}
        {call.label}
      </p>
      <dl className="mt-2 flex flex-col">
        <Row label="Vault">
          <a href={contractUrl(call.contractId)} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-ink underline-offset-2 hover:underline">
            {call.contractId}
          </a>
        </Row>
        {rows.map((r) => (
          <Row key={r.label} label={r.label}>
            <span className={r.mono ? "font-mono text-[13px] break-all text-ink" : "text-[14px] text-ink tabular-nums"}>{r.value}</span>
          </Row>
        ))}
      </dl>
      <p className="mt-2 font-mono text-[12px] leading-[1.4] break-all text-grey" aria-label={`Function call: ${signature}`}>
        {signature}
      </p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[28px] items-center justify-between gap-4">
      <dt className="flex-none text-[13px] text-sub">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
