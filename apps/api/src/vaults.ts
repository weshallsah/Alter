import { createHash } from "node:crypto";
import { hashscanContract, idToAddress, SELLING_VAULT_VERSION, type Address } from "@alter/chain";
import { charterHashInput, sameTokenId, type Call, type CharterInput, type Vault } from "@alter/core";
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

/** Refuse a sell card for a vault deployed before selling existed (version 1): it has no sell(). */
export async function requireSellingVault(vault: VaultRow, version: (address: Address) => Promise<number>): Promise<void> {
  if ((await version(vault.address as Address)) < SELLING_VAULT_VERSION) {
    throw new HttpError(409, "Your vault was made before selling existed, so it can only buy. Upgrade it from the Dashboard to use sell cards.");
  }
}

// A contract's code never changes, so its version is read once per address.
const versions = new Map<string, number>();

/** `{ canSell }` for the vault at `address`, or nothing when its version could not be read. */
export async function canSellCached(address: Address, version: (address: Address) => Promise<number>): Promise<{ canSell?: boolean }> {
  const key = address.toLowerCase();
  let v = versions.get(key);
  if (v === undefined) {
    try {
      v = await version(address);
      versions.set(key, v);
    } catch {
      return {};
    }
  }
  return { canSell: v >= SELLING_VAULT_VERSION };
}

/** Refuse a card on a token with no SaucerSwap V1 HBAR pool: Alter could never price or trade it. */
export async function requirePool(chain: { priceHbar(tokenId: string): Promise<number | null> }, tokenId: string, symbol: string): Promise<void> {
  if ((await chain.priceHbar(tokenId)) === null) {
    throw new HttpError(400, `SaucerSwap has no HBAR pool for ${symbol === tokenId ? tokenId : `${symbol} (${tokenId})`}, so Alter can't trade it.`);
  }
}

export async function requireVault(db: Db, accountId: string): Promise<VaultRow> {
  const row = await findVault(db, accountId);
  if (!row) throw new HttpError(409, "Make your vault first.");
  return row;
}

/** The vault as the browser sees it. `upgraded`: it is the new vault an upgrade just made, so it can sell. */
export const presentVault = (row: VaultRow, upgraded = false): Vault => ({
  contractId: row.contractId,
  address: row.address.toLowerCase() as Address,
  ownerAccountId: row.ownerAccountId,
  ownerEvm: row.ownerEvm.toLowerCase() as Address,
  deployTx: row.deployTx,
  url: hashscanContract(row.contractId),
  ...(upgraded ? { canSell: true } : {}),
  ...(row.moveCalls && row.previousContractId && row.previousAddress
    ? { movingFrom: { contractId: row.previousContractId, address: row.previousAddress.toLowerCase() as Address } }
    : {}),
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

export const toTinybar = (hbar: number) => BigInt(Math.round(hbar * 1e8));

export interface TokenRef {
  tokenId: string;
  symbol: string;
}

export const setLimitsCall = (vault: VaultRow, perTradeHbar: number, dailyHbar: number): Call => ({
  contractId: vault.contractId,
  fn: "setLimits",
  args: [toTinybar(perTradeHbar).toString(), toTinybar(dailyHbar).toString()],
  gas: 150_000,
  label: `Set limits: ${perTradeHbar} HBAR per trade, ${dailyHbar} HBAR per day`,
});

export const setTokenAllowedCall = (vault: VaultRow, token: TokenRef, allowed: boolean): Call => ({
  contractId: vault.contractId,
  fn: "setTokenAllowed",
  args: [idToAddress(token.tokenId), allowed],
  // Allowing also associates the vault with the token, which costs far more gas.
  gas: allowed ? 900_000 : 150_000, // allowing associates the token: measured 756k gas
  label: allowed ? `Allow ${token.symbol} (${token.tokenId}) in your vault` : `Stop allowing ${token.symbol} (${token.tokenId}) in your vault`,
});
