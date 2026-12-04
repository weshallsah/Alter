import { createHash } from "node:crypto";
import { getToken } from "@alter/chain";
import { CharterInputSchema, charterHashInput } from "@alter/core";
import { schema } from "@alter/db";
import { desc } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { HttpError, requireDb, type AppDeps } from "../deps.js";
import type { SyncStep } from "../owner.js";
import { clearStatusCache } from "./status.js";

const { charters } = schema;

export const charterRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  /** Current charter, or null if none has been saved. */
  app.get("/charter", async () => {
    const [row] = await requireDb(deps).select().from(charters).orderBy(desc(charters.version)).limit(1);
    return { charter: row ?? null };
  });

  /**
   * Save a new charter version: validate, hash, push the limits and the token
   * allowlist to the wallet contract, then store it. The worker writes the
   * hash to HCS before it makes any decision under the new version.
   */
  const save = async (req: { body: unknown }) => {
    const input = CharterInputSchema.parse(req.body);
    const db = requireDb(deps);
    const overlap = input.allowedTokens.filter((t) => input.bannedTokens.includes(t));
    if (overlap.length > 0) throw new HttpError(400, `A token cannot be both allowed and banned: ${overlap.join(", ")}`);
    if (input.maxTradeAmount > input.dailyCapAmount) {
      throw new HttpError(400, "The per-trade limit cannot be larger than the daily cap.");
    }
    for (const tokenId of [...input.allowedTokens, ...input.bannedTokens]) {
      await getToken(tokenId).catch(() => {
        throw new HttpError(400, `Token ${tokenId} was not found on Hedera testnet.`);
      });
    }

    const [previous] = await db.select().from(charters).orderBy(desc(charters.version)).limit(1);
    const hash = createHash("sha256").update(charterHashInput(input)).digest("hex");

    // On-chain first: if the wallet cannot be updated, the Charter is not saved,
    // so the database never claims limits the contract does not enforce.
    let onChain: SyncStep[] | null = null;
    if (deps.owner) {
      onChain = await deps.owner.syncCharter(input, previous?.allowedTokens ?? []);
      clearStatusCache();
      const failed = onChain.find((s) => !s.ok);
      if (failed) {
        throw new HttpError(
          502,
          `The wallet contract rejected "${failed.action}": ${failed.revert ?? failed.status}. The Charter was not saved.`,
        );
      }
    }

    if (previous?.hash === hash) return { charter: previous, onChain, unchanged: true };
    const [row] = await db
      .insert(charters)
      .values({ ...input, hash, version: (previous?.version ?? 0) + 1 })
      .returning();
    return { charter: row, onChain, unchanged: false };
  };
  app.post("/charter", save);
  app.put("/charter", save);
};
