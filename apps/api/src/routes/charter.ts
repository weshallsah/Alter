import { idToAddress, type Address } from "@alter/chain";
import { CharterInputSchema, safeTokenSymbol, type Call, type CharterInput } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf, type ChainOps } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, latestCharter, requireVault, saveCharter, setLimitsCall, setTokenAllowedCall, toTinybar, type VaultRow } from "../vaults.js";
import { eventually } from "./cards.js";
import { clearStatusCache } from "./status.js";

const CharterSaveSchema = CharterInputSchema.extend({ txIds: z.array(z.string().min(1)).max(20).default([]) });

/**
 * The owner-signed calls that make the vault's limits and allowlist match `next`. Empty when the chain already matches.
 * The tokens the vault allows today come from its TokenAllowedSet events, not the database, so a token allowed
 * outside Alter (or by a Charter that failed to save) is still disallowed when the new Charter does not allow it.
 */
export async function planCharterCalls(chain: ChainOps, vault: VaultRow, next: CharterInput): Promise<Call[]> {
  const calls: Call[] = [];
  const address = vault.address as Address;
  const [state, onChainAllowed] = await Promise.all([chain.readWallet(address), chain.vaultAllowlist(address)]);
  if (state.perTradeLimit !== toTinybar(next.maxTradeAmount) || state.dailyCap !== toTinybar(next.dailyCapAmount)) {
    calls.push(setLimitsCall(vault, next.maxTradeAmount, next.dailyCapAmount));
  }
  // A token is allowed on-chain only if the Charter allows it and does not ban it.
  for (const tokenId of new Set([...next.allowedTokens, ...next.bannedTokens, ...onChainAllowed])) {
    const wanted = next.allowedTokens.includes(tokenId) && !next.bannedTokens.includes(tokenId);
    if ((await chain.isTokenAllowed(address, idToAddress(tokenId))) === wanted) continue;
    const token = await chain.getToken(tokenId);
    calls.push(setTokenAllowedCall(vault, { tokenId, symbol: safeTokenSymbol(token.symbol, tokenId) }, wanted));
  }
  return calls;
}

/** No reading of the vault, no Charter: one the contract does not enforce would mislead the owner. */
const unreachable = (err: unknown) =>
  new HttpError(503, `The Charter was not saved: your vault could not be reached (${err instanceof Error ? err.message : String(err)}).`);

export const charterRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  async function validate(input: CharterInput) {
    const overlap = input.allowedTokens.filter((t) => input.bannedTokens.includes(t));
    if (overlap.length > 0) throw new HttpError(400, `A token cannot be both allowed and banned: ${overlap.join(", ")}`);
    if (input.maxTradeAmount > input.dailyCapAmount) throw new HttpError(400, "The per-trade limit cannot be larger than the daily cap.");
    for (const tokenId of [...input.allowedTokens, ...input.bannedTokens]) {
      await chain.getToken(tokenId).catch(() => {
        throw new HttpError(400, `Token ${tokenId} was not found on Hedera testnet.`);
      });
    }
  }

  /**
   * The user's current charter, or null when they have no vault. A vault with no charter (made outside Alter,
   * or before charters were written at deploy) gets one read from the vault itself: its limits and allowlist,
   * exactly what the contract enforces, so nothing needs signing. Every later change goes through POST /charter.
   */
  app.get("/charter", async (req) => {
    const accountId = requireAccount(deps, req);
    const db = requireDb(deps);
    const current = await latestCharter(db, accountId);
    if (current) return { charter: current };
    const vault = await findVault(db, accountId);
    if (!vault) return { charter: null };
    let state: Awaited<ReturnType<ChainOps["readWallet"]>>;
    let allowed: string[];
    try {
      [state, allowed] = await Promise.all([chain.readWallet(vault.address as Address), chain.vaultAllowlist(vault.address as Address)]);
    } catch (err) {
      throw new HttpError(503, `Your vault could not be read just now (${err instanceof Error ? err.message : String(err)}).`);
    }
    const perTrade = Number(state.perTradeLimit) / 1e8;
    const daily = Number(state.dailyCap) / 1e8;
    const { charter } = await saveCharter(db, accountId, {
      allowedTokens: [...new Set(allowed)].sort(),
      bannedTokens: [],
      maxTradeAmount: perTrade,
      dailyCapAmount: daily,
      maxSlippageBps: 100,
      statement: `Read from your vault: up to ${perTrade} HBAR per trade and ${daily} HBAR per day.`,
    });
    return { charter };
  });

  /** The calls the browser must sign so the vault enforces this charter. */
  app.post("/charter/prepare", async (req) => {
    const accountId = requireAccount(deps, req);
    const input = CharterInputSchema.parse(req.body);
    const vault = await requireVault(requireDb(deps), accountId);
    await validate(input);
    try {
      return { calls: await planCharterCalls(chain, vault, input) };
    } catch (err) {
      throw unreachable(err);
    }
  });

  /**
   * Save a new charter version after the browser signed the prepared calls.
   * The chain is read again and the charter is stored only if the vault matches it.
   */
  app.post("/charter", async (req) => {
    const accountId = requireAccount(deps, req);
    const { txIds, ...input } = CharterSaveSchema.parse(req.body);
    const db = requireDb(deps);
    const vault = await requireVault(db, accountId);
    await validate(input);
    let missing: Call[] = [];
    let matches: boolean;
    try {
      matches = await eventually(
        deps,
        async () => (missing = await planCharterCalls(chain, vault, input)).length === 0,
        txIds.length > 0 ? 5 : 1,
      );
    } catch (err) {
      throw unreachable(err);
    } finally {
      clearStatusCache(accountId);
    }
    if (!matches) {
      throw new HttpError(409, `Your vault does not match this Charter yet: ${missing.map((c) => c.label).join("; ")}. The Charter was not saved.`);
    }
    return saveCharter(db, accountId, input);
  });
};
