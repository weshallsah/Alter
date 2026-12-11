import { createHash } from "node:crypto";
import { basescanAddress, ethToWei, type Address } from "@alter/chain";
import { CALL_GAS_CAPS, charterHashInput, sameTokenId, type Call, type CharterInput, type Vault } from "@alter/core";
import { schema, type Db } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import { HttpError } from "./deps.js";

const { charters, vaults } = schema;
export type VaultRow = typeof vaults.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function findVault(db: Db | Tx, accountId: string): Promise<VaultRow | null> {
  const [row] = await db.select().from(vaults).where(eq(vaults.ownerAccountId, accountId));
  return row ?? null;
}

/** Refuse a card on a token with no Uniswap V2 ETH pool: Alter could never price or trade it. */
export async function requirePool(chain: { priceEth(tokenId: string): Promise<number | null> }, tokenId: string, symbol: string): Promise<void> {
  if ((await chain.priceEth(tokenId)) === null) {
    throw new HttpError(400, `There is no ETH pool for ${symbol === tokenId ? tokenId : `${symbol} (${tokenId})`} on Uniswap, so Alter can't trade it.`);
  }
}

export async function requireVault(db: Db, accountId: string): Promise<VaultRow> {
  const row = await findVault(db, accountId);
  if (!row) throw new HttpError(409, "Make your vault first.");
  return row;
}

/** The vault as the browser sees it. Every vault made for Base can sell. */
export const presentVault = (row: VaultRow): Vault => ({
  contractId: row.contractId,
  address: row.address.toLowerCase() as Address,
  ownerAccountId: row.ownerAccountId.toLowerCase() as Address,
  ownerEvm: row.ownerEvm.toLowerCase() as Address,
  deployTx: row.deployTx,
  url: basescanAddress(row.address),
  canSell: true,
});

export async function latestCharter(db: Db | Tx, accountId: string) {
  const [row] = await db.select().from(charters).where(eq(charters.ownerAccountId, accountId)).orderBy(desc(charters.version)).limit(1);
  return row ?? null;
}

export const charterHash = (input: CharterInput) => createHash("sha256").update(charterHashInput(input)).digest("hex");

/** Store `input` as the owner's next Charter version, unless it equals the current one. */
export async function saveCharter(db: Db | Tx, accountId: string, input: CharterInput) {
  const previous = await latestCharter(db, accountId);
  const hash = charterHash(input);
  if (previous?.hash === hash) return { charter: previous, unchanged: true };
  const [row] = await db
    .insert(charters)
    .values({ ...input, ownerAccountId: accountId, hash, version: (previous?.version ?? 0) + 1 })
    .returning();
  return { charter: row!, unchanged: false };
}

/** After the chain allows a token for an armed card, the Charter lists it too, so the agent's checks agree with the vault. */
export async function charterAllowToken(db: Db | Tx, accountId: string, tokenId: string): Promise<void> {
  const current = await latestCharter(db, accountId);
  if (!current || current.allowedTokens.some((t) => sameTokenId(t, tokenId))) return;
  const { allowedTokens, bannedTokens, maxTradeAmount, dailyCapAmount, maxSlippageBps, statement } = current;
  await saveCharter(db, accountId, {
    allowedTokens: [...allowedTokens, tokenId],
    bannedTokens,
    maxTradeAmount,
    dailyCapAmount,
    maxSlippageBps,
    statement,
  });
}

/** Whole ETH to wei. */
export const toWei = ethToWei;

export interface TokenRef {
  tokenId: string;
  symbol: string;
}

export const setLimitsCall = (vault: VaultRow, perTradeEth: number, dailyEth: number): Call => ({
  contractId: vault.address,
  fn: "setLimits",
  args: [toWei(perTradeEth).toString(), toWei(dailyEth).toString()],
  gas: CALL_GAS_CAPS.setLimits,
  label: `Set limits: ${perTradeEth} ETH per trade, ${dailyEth} ETH per day`,
});

export const setTokenAllowedCall = (vault: VaultRow, token: TokenRef, allowed: boolean): Call => ({
  contractId: vault.address,
  fn: "setTokenAllowed",
  args: [token.tokenId, allowed],
  gas: CALL_GAS_CAPS.setTokenAllowed,
  label: allowed ? `Allow ${token.symbol} (${token.tokenId}) in your vault` : `Stop allowing ${token.symbol} (${token.tokenId}) in your vault`,
});
