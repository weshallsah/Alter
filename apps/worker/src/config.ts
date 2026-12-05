import type { Address } from "@alter/chain";
import { MAX_BACKOFF_MIN } from "./backoff.js";

export interface WorkerConfig {
  agentId: string;
  /** The agent's private key. The worker is the only process that reads AGENT_KEY. */
  agentKey: string;
  wallet: Address;
  topicId: string;
  /** The owner's account ID (public). Asks are scheduled with the owner as the required signer. */
  ownerId: string | null;
  /** Longest refusal backoff, in minutes (WORKER_MAX_BACKOFF_MIN, default 30). */
  maxBackoffMin: number;
}

/** WORKER_MAX_BACKOFF_MIN, falling back to the default on a missing or bad value. */
export function parseMaxBackoffMin(raw: string | undefined): number {
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 1 && n <= 24 * 60 ? n : MAX_BACKOFF_MIN;
}

const NEEDED = ["AGENT_ACCOUNT_ID", "AGENT_KEY", "SMART_WALLET_ADDRESS", "HCS_TOPIC_ID", "SAUCERSWAP_ROUTER", "WHBAR_TOKEN_ID"] as const;

/** The worker's Hedera settings, or the names of the variables that are missing. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig | { missing: string[] } {
  const missing = NEEDED.filter((name) => !env[name]);
  if (missing.length > 0) return { missing: [...missing] };
  return {
    agentId: env.AGENT_ACCOUNT_ID!,
    agentKey: env.AGENT_KEY!,
    wallet: env.SMART_WALLET_ADDRESS! as Address,
    topicId: env.HCS_TOPIC_ID!,
    ownerId: env.OWNER_ACCOUNT_ID || null,
    maxBackoffMin: parseMaxBackoffMin(env.WORKER_MAX_BACKOFF_MIN),
  };
}
