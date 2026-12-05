"use client";

import type { ReactNode } from "react";
import { Illustration, type IllustrationName } from "@/components/illustration";
import type { Block } from "../chat-lib";

/** Every block gets its own state back through this: the change is kept with the message, so a reload shows it the same. */
export type Update<T extends Block> = (fn: (b: T) => T) => void;

/** A block's head, the same as the command tile's: art, a medium title and a grey line under it, a chip on the right. */
export function BlockHead({ art, title, sub, chip }: { art?: IllustrationName; title: ReactNode; sub?: ReactNode; chip?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-4">
      {art ? <Illustration name={art} size={56} className="flex-none" /> : null}
      <div className="min-w-0 flex-1">
        <p className="text-[17px] leading-6 font-medium tracking-[-0.01em] text-ink">{title}</p>
        {sub ? <p className="mt-0.5 text-[14px] leading-5 text-sub tabular-nums">{sub}</p> : null}
      </div>
      {chip ? <div className="flex-none self-start">{chip}</div> : null}
    </div>
  );
}

/** One label and value, as the Habits place shows a card's numbers. */
export function Fact({ label, value, action }: { label: string; value: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-[18px] text-sub">{label}</p>
        <div className="mt-0.5 text-[16px] leading-5 font-medium text-ink tabular-nums">{value}</div>
      </div>
      {action ? <div className="flex-none">{action}</div> : null}
    </div>
  );
}
