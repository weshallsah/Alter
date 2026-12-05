"use client";

import { useConfig } from "@/lib/config";

/** The network this deployment runs on, from config, and whether demo data is shown. */
export function NetworkLabel() {
  const config = useConfig().data;
  if (!config) return <span className="text-muted-foreground text-xs sm:ml-auto">Connecting…</span>;
  return (
    <span className="text-muted-foreground text-xs sm:ml-auto">
      Hedera {config.network}
      {config.network === "testnet" ? " · not real funds" : ""}
      {config.demo && <span className="text-ask"> · demo mode</span>}
    </span>
  );
}
