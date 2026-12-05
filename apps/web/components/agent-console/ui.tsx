"use client";

import type { AgentEventKind, AgentEventStatus, Verdict } from "@alter/core";
import {
  ArrowClockwise,
  ArrowsClockwise,
  ArrowsLeftRight,
  CalendarPlus,
  CalendarX,
  Cards,
  ChartLineUp,
  Coin,
  FlagCheckered,
  LockSimple,
  Notepad,
  Play,
  Scales,
  ShieldCheck,
  Vault,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import type { Part } from "./sentence";

export const KIND_ICON: Record<AgentEventKind, Icon> = {
  tick_start: Play,
  tick_end: FlagCheckered,
  lock: LockSimple,
  price_read: ChartLineUp,
  vault_read: Vault,
  card_eval: Cards,
  charter_check: ShieldCheck,
  decision: Scales,
  swap_sent: ArrowsLeftRight,
  schedule_created: CalendarPlus,
  schedule_deleted: CalendarX,
  hcs_write: Notepad,
  reconcile: ArrowsClockwise,
  hcs_retry: ArrowClockwise,
  error: WarningCircle,
};

export const VERDICT = {
  allow: { label: "Allowed", color: "var(--allow)" },
  ask: { label: "Asked", color: "var(--ask)" },
  refuse: { label: "Refused", color: "var(--refuse)" },
} as const satisfies Record<Verdict, { label: string; color: string }>;

export const STATUS_LABEL: Record<AgentEventStatus, string> = { ok: "Done", skip: "Skipped", fail: "Failed" };

/** A step's icon in a 28px circle: cyan tint when done, grey when skipped, red tint when it failed. */
export function StepIcon({ kind, status, size = 28 }: { kind: AgentEventKind; status: AgentEventStatus; size?: number }) {
  const I = KIND_ICON[kind];
  return (
    <span
      className={cx(
        "relative z-[1] inline-flex flex-none items-center justify-center rounded-full",
        status === "ok" && "bg-cyan-soft text-ink",
        status === "skip" && "bg-tile-hi text-sub",
        status === "fail" && "bg-[color-mix(in_srgb,var(--refuse)_22%,var(--tile))] text-refuse",
      )}
      style={{ width: size, height: size }}
    >
      <I size={Math.round(size * 0.54)} weight={status === "fail" ? "bold" : "regular"} aria-hidden="true" />
      <span className="sr-only">{STATUS_LABEL[status]}</span>
    </span>
  );
}

/** A coloured dot and a label, as in the chart legends. */
export function Dot({ color, children, className }: { color: string; children?: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <span aria-hidden="true" className="size-2 flex-none rounded-full" style={{ background: color }} />
      {children}
    </span>
  );
}

/** A small outlined pill for outcomes and statuses inside rows. */
export function SmallChip({ children, tone = "plain", className }: { children: ReactNode; tone?: "plain" | "fail" | "on"; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] leading-none font-medium whitespace-nowrap",
        tone === "plain" && "text-ink shadow-[inset_0_0_0_1px_var(--line)]",
        tone === "on" && "bg-ink text-bg",
        tone === "fail" && "text-refuse shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--refuse)_45%,transparent)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  return (
    <SmallChip>
      <Dot color={VERDICT[verdict].color}>{VERDICT[verdict].label}</Dot>
    </SmallChip>
  );
}

/** An ID or hash in mono, linking to HashScan when it can. */
export function MonoId({ id, label, href, className }: { id: string; label?: string; href?: string; className?: string }) {
  const cls = cx("font-mono text-[12.5px] tracking-[-0.01em] tabular-nums", className);
  if (!href) return <span className={cls} title={id}>{label ?? id}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" title={`${id} on HashScan`} className={cx(cls, "underline decoration-line underline-offset-[3px] hover:decoration-current")}>
      {label ?? id}
    </a>
  );
}

/** A step sentence: words in sans, IDs in mono. */
export function Sentence({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span> : <MonoId key={i} id={p.id} label={p.label} href={p.href} />))}
    </>
  );
}

const LOGOS: Record<string, string> = { SAUCE: "/tokens/sauce.png", WBTC: "/tokens/wbtc.png", HBAR: "/tokens/hbar.png" };

/** A real logo in a circle, or a black circle with a coin for a token we have no logo for. */
export function TokenLogo({ symbol, size = 32 }: { symbol: string; size?: number }) {
  const src = LOGOS[symbol.toUpperCase()];
  if (src) return <img src={src} alt="" width={size} height={size} className="flex-none rounded-full object-cover" style={{ width: size, height: size }} />;
  return (
    <span className="inline-flex flex-none items-center justify-center rounded-full bg-[#0a0a0a] text-white" style={{ width: size, height: size }}>
      <Coin size={Math.round(size * 0.5)} aria-hidden="true" />
    </span>
  );
}

/** One calm sentence where a panel has nothing to draw. */
export function Empty({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("text-[15px] leading-[1.4] text-sub", className)}>{children}</p>;
}

/** Why a panel could not load, in red ink, with the last good data kept elsewhere. */
export function PanelError({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="status" className={cx("flex items-start gap-2 text-[15px] leading-[1.4] text-sub", className)}>
      <WarningCircle size={18} className="mt-px flex-none text-refuse" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
