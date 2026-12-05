import type { Address } from "@alter/chain";
import { ConfirmInputSchema, type Call } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { readVaultView, ZERO_ADDRESS, type VaultView } from "../vault-view.js";
import { requireVault, type VaultRow } from "../vaults.js";
import { eventually } from "./cards.js";
import { clearStatusCache } from "./status.js";

/** Revoking is a deliberate act: the body must say so. */
const RevokeBody = z.object({ confirm: z.literal("revoke") });
const SetAgentBody = z.object({ agent: z.string().trim().min(1).max(64), confirm: z.literal(true) });
const AgentConfirmBody = ConfirmInputSchema.extend({ agent: z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((a) => a.toLowerCase() as Address) });

/** A new agent as the owner typed it: a Hedera account ID (0.0.x) or a 20-byte EVM address. */
export function parseAgentInput(text: string): { kind: "account"; accountId: string } | { kind: "address"; address: Address } | { error: string } {
  if (/^0\.0\.\d+$/.test(text)) return { kind: "account", accountId: text };
  if (/^0x[0-9a-fA-F]{40}$/.test(text)) {
    if (text.toLowerCase() === ZERO_ADDRESS) return { error: "That is the zero address. Use Revoke to remove the agent." };
    return { kind: "address", address: text.toLowerCase() as Address };
  }
  return { error: "Give a Hedera account ID like 0.0.12345 or an EVM address like 0xabc… (40 hex digits)." };
}

export const setAgentCall = (vault: VaultRow, agent: Address, label: string): Call => ({
  contractId: vault.contractId,
  fn: "setAgent",
  args: [agent],
  gas: 100_000,
  label,
});

const VIEW_MS = 3000;
const viewCache = new Map<string, { at: number; value: VaultView }>();
const clearCaches = (accountId: string) => {
  viewCache.delete(accountId);
  clearStatusCache(accountId);
};

// Pause, deposit, withdraw and setAgent are signed in the browser; the api reads the vault and plans calls, never signs.
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  /** The signed-in user's vault, read from the contract and the mirror node. */
  app.get("/wallet", async (req) => {
    const accountId = requireAccount(deps, req);
    const vault = await requireVault(requireDb(deps), accountId);
    const hit = viewCache.get(accountId);
    if (hit && Date.now() - hit.at < VIEW_MS) return { wallet: hit.value };
    try {
      const value = await readVaultView(chain, vault.address as Address);
      if (viewCache.size > 500) viewCache.clear();
      viewCache.set(accountId, { at: Date.now(), value });
      return { wallet: value };
    } catch (err) {
      app.log.warn(err);
      throw new HttpError(502, "Could not read your vault from Hedera testnet (mirror node) just now.");
    }
  });

  app.post("/wallet/refresh", async (req) => {
    clearCaches(requireAccount(deps, req));
    return { ok: true };
  });

  /**
   * Plan taking the agent's key away: setAgent(address(0)). Once signed, the contract rejects
   * every swap() call. The owner keeps full control and can set a new agent at any time.
   */
  app.post("/wallet/agent/revoke", async (req) => {
    const accountId = requireAccount(deps, req);
    RevokeBody.parse(req.body);
    const vault = await requireVault(requireDb(deps), accountId);
    return { calls: [setAgentCall(vault, ZERO_ADDRESS, "Revoke the agent: it can no longer trade from your vault")] };
  });

  /** Plan giving the agent key to an address. The worker can only trade if this is its own account (AGENT_ACCOUNT_ID). */
  app.post("/wallet/agent", async (req) => {
    const accountId = requireAccount(deps, req);
    const { agent } = SetAgentBody.parse(req.body);
    const vault = await requireVault(requireDb(deps), accountId);
    const parsed = parseAgentInput(agent);
    if ("error" in parsed) throw new HttpError(400, parsed.error);
    let address: Address;
    let agentAccountId: string | null;
    if (parsed.kind === "account") {
      const found = await chain.lookupAccount(parsed.accountId);
      if (!found) throw new HttpError(400, `Account ${parsed.accountId} was not found on Hedera testnet.`);
      address = found.evmAddress;
      agentAccountId = found.accountId;
    } else {
      address = parsed.address;
      agentAccountId = (await chain.lookupAccount(address))?.accountId ?? null;
    }
    if (agentAccountId === accountId || address === vault.ownerEvm.toLowerCase()) {
      throw new HttpError(400, "The owner cannot also be the agent: the agent's key is meant to be the limited one.");
    }
    const workerAgent = process.env.AGENT_ACCOUNT_ID;
    return {
      calls: [setAgentCall(vault, address, `Make ${agentAccountId ?? address} the agent of your vault`)],
      agent: { address, accountId: agentAccountId },
      warning:
        workerAgent && agentAccountId !== workerAgent
          ? `The worker signs with ${workerAgent}, so its swaps will be rejected until that account is the agent again.`
          : null,
    };
  });

  /** After the browser signed setAgent: re-read the vault and answer only when the chain names `agent`. */
  app.post("/wallet/agent/confirm", async (req) => {
    const accountId = requireAccount(deps, req);
    const { agent } = AgentConfirmBody.parse(req.body);
    const vault = await requireVault(requireDb(deps), accountId);
    const matches = await eventually(deps, async () => (await chain.readWallet(vault.address as Address)).agent.toLowerCase() === agent);
    clearCaches(accountId);
    if (!matches) throw new HttpError(409, "Your vault does not name that agent yet. If you just signed, wait a few seconds and confirm again.");
    return { ok: true, agent: agent === ZERO_ADDRESS ? null : agent };
  });
};
