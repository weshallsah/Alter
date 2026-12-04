import { hashscanTx, type TxOutcome } from "@alter/chain";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireOwner, type AppDeps } from "../deps.js";
import { clearStatusCache } from "./status.js";

const AmountBody = z.object({ amount: z.number().positive().max(100_000) });
const PauseBody = z.object({ paused: z.boolean() });

function result(what: string, tx: TxOutcome) {
  clearStatusCache();
  if (!tx.ok) throw new HttpError(502, `${what} failed on-chain: ${tx.revert ?? tx.status}`);
  return { ok: true, txId: tx.txId, status: tx.status, txUrl: hashscanTx(tx.txId) };
}

// Owner actions on the wallet contract. Signed with OWNER_KEY: a demo-only shortcut (see owner.ts).
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  /** The owner's pause switch. While paused the contract rejects every agent swap. */
  app.post("/wallet/pause", async (req) => {
    const { paused } = PauseBody.parse(req.body);
    return result(paused ? "Pause" : "Resume", await requireOwner(deps).setPaused(paused));
  });

  app.post("/wallet/deposit", async (req) => {
    const { amount } = AmountBody.parse(req.body);
    return result("Deposit", await requireOwner(deps).deposit(amount));
  });

  app.post("/wallet/withdraw", async (req) => {
    const { amount } = AmountBody.parse(req.body);
    return result("Withdraw", await requireOwner(deps).withdraw(amount));
  });
};
