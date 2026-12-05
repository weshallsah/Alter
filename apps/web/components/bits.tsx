import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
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
    </a>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="border-refuse/40 bg-refuse/10 text-refuse rounded-md border px-3 py-2 text-sm">
      {children}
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

const VERDICT: Record<Verdict, { label: string; className: string }> = {
  allow: { label: "Allowed", className: "bg-allow text-white" },
  ask: { label: "Asked owner", className: "bg-ask text-white" },
  refuse: { label: "Refused", className: "bg-refuse text-white" },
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
  if (event === "approved" && txStatus && txStatus !== "SUCCESS")
    return <Badge className="bg-refuse border-transparent text-white">Signed, trade failed</Badge>;
  if (event === "approved") return <Badge className="bg-allow border-transparent text-white">Owner approved</Badge>;
  if (event === "rejected") return <Badge className="bg-refuse border-transparent text-white">Owner rejected</Badge>;
  const v = VERDICT[verdict];
  return <Badge className={cn("border-transparent", v.className)}>{v.label}</Badge>;
}

/** A label and its value on one row. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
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
