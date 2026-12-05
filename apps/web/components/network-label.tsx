"use client";

import { useConfig } from "@/lib/config";

/** The network this deployment runs on, from config, and whether demo data is shown. */
export function NetworkLabel() {
  const config = useConfig().data;
  if (!config) return <span className="text-muted-foreground text-xs sm:ml-auto">Connecting…</span>;
  return (
    <span className="text-muted-foreground flex items-center gap-2 text-xs sm:ml-auto">
      {config.demo && (
        <span
          className="border-ask bg-ask/15 text-ask rounded border px-1.5 py-0.5 font-semibold tracking-wide uppercase"
          title="ALTER_DEMO=1: seeded demo trades and the saved sample history are shown, each labelled"
        >
          Demo data
        </span>
      )}
      <span>
        Hedera {config.network}
        {config.network === "testnet" ? " · not real funds" : ""}
      </span>
    </span>
  );
}
