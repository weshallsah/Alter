const WORDS: Record<string, string> = {
  NotAgent: "Your vault refused it: Alter's agent no longer holds its key.",
  WalletPaused: "Your vault refused it: the vault is paused.",
  TokenNotAllowed: "Your vault refused it: the token is not allowed in the vault.",
  OverPerTradeLimit: "Your vault refused it: the trade is over the vault's per-trade limit.",
  OverDailyCap: "Your vault refused it: the vault's daily cap is used up.",
  InsufficientBalance: "Your vault refused it: the vault does not hold enough HBAR.",
  InsufficientTokenBalance: "Your vault refused it: the vault does not hold enough of the token to sell.",
};

/** A vault revert (e.g. "NotAgent()") or a status as one plain sentence for the log. */
export function revertWords(revert: string | undefined, status: string): string {
  const name = revert?.match(/^(\w+)/)?.[1];
  if (name && WORDS[name]) return WORDS[name];
  return `Your vault refused it on-chain (${revert ?? status}).`;
}
