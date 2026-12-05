import { getAccount, hashscanTx, networkName, type Address, type TxOutcome } from "@alter/chain";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireOwner, type AppDeps } from "../deps.js";
import { readVaultView, ZERO_ADDRESS, type VaultView } from "../vault-view.js";
import { clearStatusCache } from "./status.js";

const AmountBody = z.object({ amount: z.number().positive().max(100_000) });
const PauseBody = z.object({ paused: z.boolean() });
/** Revoking is a deliberate act: the body must say so. */
const RevokeBody = z.object({ confirm: z.literal("revoke") });
const SetAgentBody = z.object({ agent: z.string().trim().min(1).max(64), confirm: z.literal(true) });

/** A new agent as the owner typed it: a Hedera account ID (0.0.x) or a 20-byte EVM address. */
export function parseAgentInput(text: string): { kind: "account"; accountId: string } | { kind: "address"; address: Address } | { error: string } {
  if (/^0\.0\.\d+$/.test(text)) return { kind: "account", accountId: text };
  if (/^0x[0-9a-fA-F]{40}$/.test(text)) {
    if (text.toLowerCase() === ZERO_ADDRESS) return { error: "That is the zero address. Use Revoke to remove the agent." };
    return { kind: "address", address: text.toLowerCase() as Address };
  }
  return { error: "Give a Hedera account ID like 0.0.12345 or an EVM address like 0xabc… (40 hex digits)." };
}

let walletCache: { at: number; value: VaultView } | undefined;
const clearCaches = () => {
  walletCache = undefined;
  clearStatusCache();
};

function result(what: string, tx: TxOutcome) {
  clearCaches();
  if (!tx.ok) throw new HttpError(502, `${what} failed on-chain: ${tx.revert ?? tx.status}`);
  return { ok: true, txId: tx.txId, status: tx.status, txUrl: hashscanTx(tx.txId) };
}

// Owner actions on the wallet contract. Signed with OWNER_KEY: a demo-only shortcut (see owner.ts).
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  /** The agent's smart wallet, read from the contract and the mirror node. */
  app.get("/wallet", async () => {
    const address = process.env.SMART_WALLET_ADDRESS as Address | undefined;
    if (!address) throw new HttpError(503, "No smart wallet is configured: set SMART_WALLET_ADDRESS in .env.");
    if (walletCache && Date.now() - walletCache.at < 3000) return { wallet: walletCache.value };
    try {
      const value = await readVaultView(address);
      walletCache = { at: Date.now(), value };
      return { wallet: value };
    } catch (err) {
      app.log.warn(err);
      throw new HttpError(502, `Could not read the smart wallet from Hedera ${networkName()} (mirror node) just now.`);
    }
  });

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

  /**
   * Take the agent's key away: setAgent(address(0)). From then on the contract rejects
   * every swap() call. The owner keeps full control and can set a new agent at any time.
   */
  app.post("/wallet/agent/revoke", async (req) => {
    RevokeBody.parse(req.body);
    return result("Revoke the agent", await requireOwner(deps).setAgent(ZERO_ADDRESS));
  });

  /** Give the agent key to an address. The worker can only trade if this is its own account (AGENT_ACCOUNT_ID). */
  app.post("/wallet/agent", async (req) => {
    const { agent } = SetAgentBody.parse(req.body);
    const owner = requireOwner(deps);
    const parsed = parseAgentInput(agent);
    if ("error" in parsed) throw new HttpError(400, parsed.error);
    let address: Address;
    let accountId: string | null = null;
    if (parsed.kind === "account") {
      const account = await getAccount(parsed.accountId).catch(() => null);
      if (!account) throw new HttpError(400, `Account ${parsed.accountId} was not found on Hedera ${networkName()}.`);
      address = account.evm_address.toLowerCase() as Address;
      accountId = account.account;
    } else {
      address = parsed.address;
      accountId = await getAccount(address)
        .then((a) => a.account)
        .catch(() => null);
    }
    const ownerAccount = process.env.OWNER_ACCOUNT_ID;
    if (ownerAccount && accountId === ownerAccount) {
      throw new HttpError(400, "The owner cannot also be the agent: the agent's key is meant to be the limited one.");
    }
    const out = result("Set the agent", await owner.setAgent(address));
    const workerAgent = process.env.AGENT_ACCOUNT_ID;
    return {
      ...out,
      agent: { address, accountId },
      warning:
        workerAgent && accountId !== workerAgent
          ? `The worker signs with ${workerAgent}, so its swaps will be rejected until that account is the agent again.`
          : null,
    };
  });
};
