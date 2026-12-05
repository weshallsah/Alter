export interface WorkerConfig {
  agentId: string;
  /** The agent's private key. The worker is the only process that reads AGENT_KEY. */
  agentKey: string;
  topicId: string;
  /** Most HBAR the agent spends on fees for one owner in one UTC day (MAX_AGENT_GAS_HBAR_PER_OWNER_DAY). */
  maxGasHbarPerOwnerDay?: number;
}

export const NEEDED = ["AGENT_ACCOUNT_ID", "AGENT_KEY", "HCS_TOPIC_ID", "SAUCERSWAP_ROUTER", "WHBAR_TOKEN_ID"] as const;

export const DEFAULT_MAX_GAS_HBAR_PER_OWNER_DAY = 2;

/** The worker's Hedera settings, or the names of the variables that are missing. Vaults and owners come from the database. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig | { missing: string[] } {
  const missing = NEEDED.filter((name) => !env[name]);
  if (missing.length > 0) return { missing: [...missing] };
  const gasCap = Number(env.MAX_AGENT_GAS_HBAR_PER_OWNER_DAY);
  return {
    agentId: env.AGENT_ACCOUNT_ID!,
    agentKey: env.AGENT_KEY!,
    topicId: env.HCS_TOPIC_ID!,
    maxGasHbarPerOwnerDay: env.MAX_AGENT_GAS_HBAR_PER_OWNER_DAY && gasCap > 0 ? gasCap : DEFAULT_MAX_GAS_HBAR_PER_OWNER_DAY,
  };
}
