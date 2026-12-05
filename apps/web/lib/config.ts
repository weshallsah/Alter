"use client";

import { usePoll, type Poll } from "@/lib/client";
import type { AppConfig } from "@/lib/types";

/** This deployment's config (network, links, vault, demo mode, allowed tokens). It changes rarely: read once a minute. */
export function useConfig(): Poll<AppConfig> {
  return usePoll<AppConfig>("/config", 60_000);
}

/** Example token for hints and placeholders: the first token the vault allows, or null when there is none. */
export const exampleToken = (config: AppConfig | null) => config?.tokens[0] ?? null;
