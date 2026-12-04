import type { Db } from "@alter/db";
import type { Extraction } from "./compile.js";
import type { OwnerOps } from "./owner.js";

export interface AppDeps {
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
  db?: Db;
  /** Owner-signed wallet actions (demo-only shortcut). Null when OWNER_KEY or the wallet address is not set. */
  owner?: OwnerOps | null;
  /** Ask the LLM to read the owner's card text. Absent when no LLM key is set. */
  extract?: (ownerText: string) => Promise<Extraction>;
  logger?: boolean;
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
