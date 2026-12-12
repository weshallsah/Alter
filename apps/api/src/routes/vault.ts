import { VaultVerifyError, weiToEth, type Address, type VerifiedVault, type WalletState } from "@alter/chain";
import type { Me } from "@alter/core";
import { schema } from "@alter/db";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf, vaultDeployConfig, type VaultDeployConfig } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { findVault, latestCharter, presentVault, saveCharter, type VaultRow } from "../vaults.js";
import { clearStatusCache } from "./status.js";

const { vaults } = schema;

const RegisterInputSchema = z.object({
  vaultAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "vaultAddress must be a 0x address"),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "txHash must be a 0x transaction hash"),
});

export const vaultRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const db = () => requireDb(deps);

  /** Save a verified vault for its owner, with a first Charter taken from the vault's own limits. */
  async function saveVault(accountId: string, verified: VerifiedVault, state: WalletState): Promise<VaultRow> {
    app.log.info({ accountId, address: verified.address, txHash: verified.txHash, blockNumber: String(verified.blockNumber) }, "vault registered");
    const row = await db().transaction(async (tx) => {
      const [row] = await tx
        .insert(vaults)
        .values({ ownerAccountId: accountId, ownerEvm: accountId, contractId: verified.address, address: verified.address, deployTx: verified.txHash, deployBlock: verified.blockNumber })
        .returning();
      if (!(await latestCharter(tx, accountId))) {
        const perTrade = weiToEth(state.perTradeLimit);
        const daily = weiToEth(state.dailyCap);
        await saveCharter(tx, accountId, {
          allowedTokens: [],
          bannedTokens: [],
          maxTradeAmount: perTrade,
          dailyCapAmount: daily,
          maxSlippageBps: 100,
          statement: `Set when the vault was made: up to ${perTrade} ETH per trade and ${daily} ETH per day.`,
        });
      }
      return row!;
    });
    clearStatusCache(accountId);
    return row;
  }

  // An account with no saved vault is looked up on chain at most once a minute.
  const recoverAfter = new Map<string, number>();
  /**
   * A signed-in owner with no saved vault (a reconnect after the database lost it) gets the vault they already deployed
   * back, found on chain by owner address, with Alter's agent wallet still bound to it. Never throws.
   */
  async function recoverVault(accountId: string): Promise<VaultRow | null> {
    if (Date.now() < (recoverAfter.get(accountId) ?? 0)) return null;
    recoverAfter.set(accountId, Date.now() + 60_000);
    if (recoverAfter.size > 1000) recoverAfter.clear();
    try {
      const cfg = vaultDeployConfig();
      const found = await chain.findOwnerVault({ owner: accountId as Address, agent: cfg.agent, router: cfg.router, weth: cfg.weth });
      if (!found) return null;
      return await saveVault(accountId, found, await chain.readWallet(found.address));
    } catch (err) {
      app.log.warn({ err, accountId }, "could not look for an existing vault");
      return (await findVault(db(), accountId)) ?? null;
    }
  }

  app.get("/me", async (req): Promise<Me> => {
    const accountId = requireAccount(deps, req);
    const vault = (await findVault(requireDb(deps), accountId)) ?? (await recoverVault(accountId));
    return {
      accountId: accountId as `0x${string}`,
      evmAddress: accountId as `0x${string}`,
      vault: vault ? presentVault(vault) : null,
    };
  });

  /**
   * Public values the owner's browser needs to build the vault deploy transaction (buildVaultDeployTx in @alter/chain).
   * No session needed and no key: the agent address, router, WETH, default limits in wei, and the chain id.
   */
  app.get("/vault/deploy-config", async (): Promise<VaultDeployConfig> => vaultDeployConfig());

  /**
   * The owner's wallet deployed the vault; record it once the chain confirms it. Nothing is sent from here.
   * Idempotent for the same vault; a second, different vault for the same owner is refused.
   */
  app.post("/vault/register", limited(deps, "vault"), async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const input = RegisterInputSchema.parse(req.body);
    const vaultAddress = input.vaultAddress.toLowerCase() as Address;
    const txHash = input.txHash.toLowerCase() as `0x${string}`;
    const send = (row: VaultRow, created: boolean) =>
      reply.status(created ? 201 : 200).send({ vault: presentVault(row), deployTx: row.deployTx, calls: [] });

    const existing = await findVault(db(), accountId);
    if (existing) {
      if (existing.address.toLowerCase() === vaultAddress) return send(existing, false);
      throw new HttpError(409, `You already have a vault (${existing.address}). Alter keeps one vault per owner.`);
    }

    const cfg = vaultDeployConfig();
    let verified;
    try {
      verified = await chain.verifyVault({ vaultAddress, txHash, owner: accountId as Address, agent: cfg.agent, router: cfg.router, weth: cfg.weth });
    } catch (err) {
      if (err instanceof VaultVerifyError) throw new HttpError(err.code === "tx_not_found" ? 409 : 422, err.message);
      app.log.error(err);
      throw new HttpError(502, "Base Sepolia could not be read to check your vault. Nothing was saved; try again.");
    }

    // The limits come from the vault itself, so the first Charter matches what the owner deployed.
    const state = await chain.readWallet(verified.address).catch((err: unknown) => {
      app.log.error(err);
      throw new HttpError(502, "Base Sepolia could not be read to check your vault. Nothing was saved; try again.");
    });
    try {
      return send(await saveVault(accountId, verified, state), true);
    } catch (err) {
      // A parallel click registered the same vault first.
      const raced = await findVault(db(), accountId);
      if (raced && raced.address.toLowerCase() === verified.address) return send(raced, false);
      app.log.error({ err, accountId, address: verified.address }, "vault verified but not saved");
      throw new HttpError(500, `Your vault (${verified.address}) is on chain but could not be saved. Try again, or contact the operator with this address.`);
    }
  });
};
