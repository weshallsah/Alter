"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { exitFast, spring } from "@/lib/motion";
import { useVaultState } from "@/lib/vault-state";

/** A quiet line above every place while the vault is paused on-chain. */
export function PausedNote() {
  const { view } = useVaultState();
  const onCharter = usePathname().startsWith("/charter");
  const paused = view?.paused === true;

  return (
    <AnimatePresence initial={false}>
      {paused ? (
        <motion.div
          key="paused"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1, transition: spring }}
          exit={{ height: 0, opacity: 0, transition: exitFast }}
          className="overflow-hidden"
        >
          <div role="status" className="mb-10 flex min-h-[48px] items-center gap-3 rounded-[14px] bg-field px-4 py-2.5 md:mb-12">
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 flex-none text-sub" fill="currentColor">
              <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
              <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
            </svg>
            <p className="flex-1 text-[15px] leading-[1.35] tracking-[-0.01em] text-text2">
              Alter is paused. Nothing trades from your vault until you resume.
            </p>
            {onCharter ? null : (
              <Link href="/charter" className="more flex-none rounded text-[15px]">
                Resume <span aria-hidden="true">›</span>
              </Link>
            )}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
