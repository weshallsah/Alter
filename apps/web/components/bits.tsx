import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { timeAgo } from "@/lib/client";
import { withNextStep } from "@/lib/plain";
import { cn } from "@/lib/utils";
import type { Verdict } from "@/lib/types";

/** A link that opens HashScan or the mirror node in a new tab. */
export function ExtLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn("underline decoration-dotted underline-offset-4 hover:decoration-solid", className)}
    >
      {children}
      <span aria-hidden> ↗</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** An error, always followed by what to do next. */
export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="border-refuse/40 bg-refuse/10 text-refuse rounded-md border px-3 py-2 text-sm">
      {typeof children === "string" ? withNextStep(children) : children}
    </p>
  );
}

export function OkNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="status" className="border-allow/40 bg-allow/10 text-allow rounded-md border px-3 py-2 text-sm">
      {children}
    </p>
  );
}

/** A friendly loading line. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
      <span aria-hidden className="border-muted-foreground/40 border-t-foreground size-3.5 rounded-full border-2 motion-safe:animate-spin" />
      {children}
    </p>
  );
}

/** A friendly empty state: what is missing, and what will make it appear. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="bg-secondary/40 rounded-md border border-dashed px-3 py-3 text-sm">
      <p className="font-medium">{title}</p>
      {children && <p className="text-muted-foreground mt-0.5 text-xs">{children}</p>}
    </div>
  );
}

/** A time shown relative ("5 min ago"), with the exact date and time on hover. */
export function When({ iso, className }: { iso: string; className?: string }) {
  const exact = new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
  return (
    <time dateTime={iso} title={exact} className={className}>
      {timeAgo(iso)}
    </time>
  );
}

/** A technical word that has to stay, with its meaning on hover and keyboard focus. */
export function Term({ children, meaning }: { children: ReactNode; meaning: string }) {
  return (
    <span className="term" title={meaning} tabIndex={0}>
      {children}
      <span className="sr-only"> ({meaning})</span>
    </span>
  );
}

const VERDICT: Record<Verdict, { label: string; className: string }> = {
  allow: { label: "Bought", className: "bg-allow text-white" },
  ask: { label: "Asked you", className: "bg-ask text-white" },
  refuse: { label: "Not bought", className: "bg-refuse text-white" },
};

export function VerdictBadge({
  verdict,
  event,
  txStatus,
}: {
  verdict: Verdict;
  event?: "evaluated" | "approved" | "rejected";
  txStatus?: string | null;
}) {
  // The owner signed, but the scheduled trade did not go through: never show that as a plain approval.
  if (event === "approved" && txStatus && txStatus !== "SUCCESS") return <Badge className="bg-refuse border-transparent text-white">Approved, failed</Badge>;
  if (event === "approved") return <Badge className="bg-allow border-transparent text-white">You approved</Badge>;
  if (event === "rejected") return <Badge className="bg-refuse border-transparent text-white">You rejected</Badge>;
  if (verdict === "allow" && txStatus && txStatus !== "SUCCESS") return <Badge className="bg-refuse border-transparent text-white">Failed</Badge>;
  const v = VERDICT[verdict];
  return <Badge className={cn("border-transparent", v.className)}>{v.label}</Badge>;
}

/** A label and its value on one row. */
export function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">{children}</h3>;
}

/** A small bordered tile: a large number, its unit, a label and an optional note. */
export function StatTile({ label, value, unit, note, className }: { label: string; value: ReactNode; unit?: string; note?: ReactNode; className?: string }) {
  return (
    <div className={cn("bg-background min-w-0 rounded-md border px-3 py-2", className)}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5">
        <span className="text-xl leading-tight font-semibold tabular-nums">{value}</span>
        {unit && <span className="text-muted-foreground text-xs"> {unit}</span>}
        {note && <span className="text-muted-foreground block text-xs">{note}</span>}
      </dd>
    </div>
  );
}
