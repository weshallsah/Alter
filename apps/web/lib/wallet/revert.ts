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
  InsufficientBalance: { selector: "0xcf479181", words: "The vault doesn't hold enough ETH." },
  InsufficientTokenBalance: { selector: "0xebd6ced9", words: "The vault doesn't hold enough of the token to sell." },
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

/** The revert data (0x + selector...) buried in a viem error, or null when the error carries none. */
export function revertDataOf(err: unknown): string | null {
  const walk = (err as { walk?: (fn: (e: unknown) => boolean) => unknown } | null)?.walk;
  const found = typeof walk === "function" ? (walk.call(err, (e) => typeof (e as { data?: unknown })?.data === "string" && /^0x[0-9a-fA-F]{8}/.test((e as { data: string }).data)) as { data?: string } | null) : null;
  return found?.data ?? null;
}

/** A failed transaction keeps its ID (for the View link) and its revert data (for the reason). */
export function failedTx(err: unknown, txId: string, revert: string | null = null): Error & { txId: string; revert: string | null } {
  const e = err instanceof Error ? err : new Error(String(err));
  return Object.assign(e, { txId, revert });
}

/** True for an error that means the transaction reached Base Sepolia and reverted. */
export const isRevert = (err: unknown) =>
  (err as { revert?: unknown } | null)?.revert !== undefined || (err instanceof Error && /execution reverted|transaction reverted|reverted on-?chain/i.test(err.message));
