"use client";

import { useEffect, useState } from "react";

/** After this long without an answer the wallet is likely stuck, so the flow lets go and offers Cancel. */
export const WALLET_PATIENCE_MS = 90_000;

export function useStalled(active: boolean, ms = WALLET_PATIENCE_MS): boolean {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (!active) return;
    const t = setTimeout(() => setStalled(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return active && stalled;
}
