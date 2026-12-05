import type { Db } from "@alter/db";
import type { Habit, Network, PricePoint, Trade } from "@alter/core";
import type { ChatReply } from "./chat.js";
import type { Extraction } from "./compile.js";
import type { OwnerOps } from "./owner.js";

export interface AppDeps {
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
  db?: Db;
  /** Owner-signed wallet actions (demo-only shortcut). Null when OWNER_KEY or the wallet address is not set. */
  owner?: OwnerOps | null;
  /** Read an account's swap history and the price series of the tokens it traded. */
  history?: (accountId: string, network: Network) => Promise<HistoryResult>;
  /** Display symbol of a token. Defaults to a mirror-node lookup. */
  tokenSymbol?: (tokenId: string, network: Network) => Promise<string>;
  /** Ask the LLM to re-word a habit sentence. Absent when no LLM key is set. The result is checked by code. */
  word?: (habit: Habit, tokenSymbol: string, sentence: string) => Promise<string>;
  /** Ask the LLM to read the owner's card text into CardInput fields. Absent when no LLM key is set. */
  extract?: (ownerText: string) => Promise<Extraction>;
  /** Ask the LLM a read-only question over records (chat). Absent when no LLM key is set. The answer is checked by code. */
  ask?: (prompt: string) => Promise<ChatReply>;
  logger?: boolean;
}

/** What the history reader returns (see getHistory in @alter/chain). */
export interface HistoryResult {
  source: "live" | "sample";
  label?: string;
  note?: string;
  trades: Trade[];
  pricesByToken: Record<string, PricePoint[]>;
  from: string;
  to: string;
  /** Transaction IDs made by scripts/seed-history.ts (seeded demo data). */
  seededTxIds?: string[];
  /** Seeded trades left out because demo mode is off. */
  hiddenSeededCount?: number;
}

/** An error with an HTTP status and a message that is safe to show the owner. */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function requireDb(deps: AppDeps): Db {
  if (!deps.db) throw new HttpError(503, "The database is not available.");
  return deps.db;
}

export function requireOwner(deps: AppDeps): OwnerOps {
  if (!deps.owner) {
    throw new HttpError(503, "Owner actions need OWNER_ACCOUNT_ID, OWNER_KEY and SMART_WALLET_ADDRESS in .env.");
  }
  return deps.owner;
}
