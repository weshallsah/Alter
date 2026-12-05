"use client";

import { AnimatePresence, motion, type Variants } from "motion/react";
import { LayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { usePathname } from "next/navigation";
import { useContext, useRef, type ReactNode } from "react";
import { exitFast } from "@/lib/motion";

// Keeps the outgoing place rendering its own tree while it animates out.
function Frozen({ children }: { children: ReactNode }) {
  const ctx = useContext(LayoutRouterContext);
  const frozen = useRef(ctx).current;
  return <LayoutRouterContext.Provider value={frozen}>{children}</LayoutRouterContext.Provider>;
}

const variants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.18, ease: "easeOut" } },
  exit: { opacity: 0, transition: exitFast },
};

/** Changing place crossfades; the tabs already show where you went. */
export function PlaceTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="relative">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={pathname} variants={variants} initial="enter" animate="center" exit="exit">
          <Frozen>{children}</Frozen>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
