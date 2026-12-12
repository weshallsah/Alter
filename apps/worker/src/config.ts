import { listedToken, normalizeTokenId, type ListedToken } from "@alter/core";

export { listedToken };

export interface WorkerConfig {
  /** The agent's address (AGENT_ADDRESS), a lowercase 0x address. */
  agentId: string;
  /** The agent's private key. The worker is the only process that reads AGENT_KEY. */
  agentKey: string;
  /** Most ETH the agent spends on fees for one owner in one UTC day (MAX_AGENT_GAS_ETH_PER_OWNER_DAY). */
  maxGasEthPerOwnerDay?: number;
}

export const NEEDED = ["BASE_RPC_URL", "V2_ROUTER", "WETH", "AGENT_KEY", "AGENT_ADDRESS"] as const;

export const DEFAULT_MAX_GAS_ETH_PER_OWNER_DAY = 0.002;

/** The worker's Base settings, or the names of the variables that are missing. Vaults and owners come from the database. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig | { missing: string[] } {
  const missing = NEEDED.filter((name) => !env[name]);
  if (missing.length > 0) return { missing: [...missing] };
  const gasCap = Number(env.MAX_AGENT_GAS_ETH_PER_OWNER_DAY);
  return {
    agentId: env.AGENT_ADDRESS!.toLowerCase(),
    agentKey: env.AGENT_KEY!,
    maxGasEthPerOwnerDay: env.MAX_AGENT_GAS_ETH_PER_OWNER_DAY && gasCap > 0 ? gasCap : DEFAULT_MAX_GAS_ETH_PER_OWNER_DAY,
  };
}

/** TEST_STOCKS: a JSON array of {tokenId, symbol, name}. Empty, unset or malformed gives no listed tokens; bad entries are dropped. */
export function readListedTokens(env: NodeJS.ProcessEnv = process.env): ListedToken[] {
  const raw = env.TEST_STOCKS?.trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: ListedToken[] = [];
  for (const t of parsed) {
    if (!t || typeof t !== "object") continue;
    const { tokenId, symbol, name } = t as Record<string, unknown>;
    if (typeof tokenId !== "string" || typeof symbol !== "string" || typeof name !== "string") continue;
    try {
      out.push({ tokenId: normalizeTokenId(tokenId), symbol, name });
    } catch {
      // not an address
    }
  }
  return out;
}

/** Watch's settings (docs/watch/contract.md §5). STUB (stage 3): stage 6 implements. */
export interface WatchConfig {
  intervalMs: number;
  model: string;
  dailyUsd: number;
  scoring: boolean;
  fixtures: boolean;
  fixtureOwner: string | null;
  demoTokensFile: string;
}
export function readWatchConfig(_env: NodeJS.ProcessEnv = process.env): WatchConfig | { error: string } {
  throw new Error("not implemented: readWatchConfig");
}
