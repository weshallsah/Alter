import { MIRROR_URL } from "./config";

/** AlterVault's custom errors (contracts/AlterVault.sol): selector, name, plain words. revert.test.ts checks the selectors. */
export const VAULT_ERRORS: Record<string, { selector: string; words: string }> = {
  NotOwner: { selector: "0x30cd7471", words: "Only the vault's owner can do this." },
  NotAgent: { selector: "0x0d9ab13f", words: "Only the vault's agent can do this." },
  WalletPaused: { selector: "0x4083609a", words: "The vault is paused." },
  TokenNotAllowed: { selector: "0x94403b70", words: "The vault doesn't allow this token." },
  OverPerTradeLimit: { selector: "0xa457a502", words: "The amount is over the per-trade limit." },
  OverDailyCap: { selector: "0xea5c0592", words: "The amount is over today's cap." },
  ZeroAmount: { selector: "0x1f2a2005", words: "The amount is zero." },
  ZeroAddress: { selector: "0xd92e233d", words: "The address is empty." },
  InsufficientBalance: { selector: "0xcf479181", words: "The vault doesn't hold enough HBAR." },
  InsufficientTokenBalance: { selector: "0xebd6ced9", words: "The vault doesn't hold enough of the token to sell." },
  AssociationFailed: { selector: "0xe9ca881b", words: "Hedera wouldn't link the token to the vault." },
  TransferFailed: { selector: "0x90b8ec18", words: "The transfer didn't go through." },
};

const NAME = new RegExp(`\\b(${Object.keys(VAULT_ERRORS).join("|")})\\b`);

/** Plain words for a revert, from its data (0x + selector) or an error name in the text; null when unknown. */
export function revertReason(data: string | null | undefined, text = ""): string | null {
  const selector = data && /^0x[0-9a-fA-F]{8}/.test(data) ? data.slice(0, 10).toLowerCase() : null;
  if (selector) for (const e of Object.values(VAULT_ERRORS)) if (e.selector === selector) return e.words;
  const m = NAME.exec(`${data ?? ""} ${text}`);
  return m ? VAULT_ERRORS[m[1]!]!.words : null;
}

/** "0.0.5@1700000000.000000001" -> "0.0.5-1700000000-000000001", the form the mirror node takes. */
export const mirrorTxId = (txId: string) => txId.replace(/^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/, "$1-$2-$3");

/** The revert data of a failed contract call, from the mirror node; null if it isn't there yet. */
export async function fetchRevertData(txId: string, get: typeof fetch = fetch, tries = 3, waitMs = 1000): Promise<string | null> {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    try {
      const res = await get(`${MIRROR_URL}/api/v1/contracts/results/${mirrorTxId(txId)}`, { cache: "no-store" });
      if (!res.ok) continue;
      const body = (await res.json()) as { error_message?: string | null };
      if (body.error_message) return body.error_message;
    } catch {
      // The mirror node lags consensus by a few seconds; try again.
    }
  }
  return null;
}

/** A failed transaction keeps its ID (for the View link) and its revert data (for the reason). */
export function failedTx(err: unknown, txId: string, revert: string | null = null): Error & { txId: string; revert: string | null } {
  const e = err instanceof Error ? err : new Error(String(err));
  return Object.assign(e, { txId, revert });
}

export const isRevert = (err: unknown) => {
  const status = (err as { status?: { toString(): string } } | null)?.status?.toString();
  return status === "CONTRACT_REVERT_EXECUTED" || (err instanceof Error && err.message.includes("CONTRACT_REVERT_EXECUTED"));
};
