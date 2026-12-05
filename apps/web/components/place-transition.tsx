"use client";

import { AnimatePresence, motion, type Variants } from "motion/react";
import { LayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { usePathname } from "next/navigation";
import { useContext, useRef, type ReactNode } from "react";
import { exitFast, spring } from "@/lib/motion";
import { placeIndex } from "@/lib/places";

// Keeps the outgoing place rendering its own tree while it animates out.
function Frozen({ children }: { children: ReactNode }) {
  const ctx = useContext(LayoutRouterContext);
  const frozen = useRef(ctx).current;
  return <LayoutRouterContext.Provider value={frozen}>{children}</LayoutRouterContext.Provider>;
}

const SHIFT = 28;

const variants: Variants = {
  enter: (dir: number) => ({ opacity: 0, y: dir * SHIFT }),
  center: { opacity: 1, y: 0, transition: spring },
  exit: (dir: number) => ({ opacity: 0, y: dir * -SHIFT * 0.5, transition: exitFast }),
};

/** Moving down the rail slides the place up; moving up slides it down. */
export function PlaceTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const idx = placeIndex(pathname);
  const nav = useRef({ path: pathname, idx, dir: 0 });
  if (nav.current.path !== pathname) {
    nav.current = { path: pathname, idx, dir: Math.sign(idx - nav.current.idx) || 1 };
  }
  const dir = nav.current.dir;

  return (
    <div className="relative">
      <AnimatePresence mode="popLayout" initial={false} custom={dir}>
        <motion.div key={pathname} custom={dir} variants={variants} initial="enter" animate="center" exit="exit">
          <Frozen>{children}</Frozen>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
