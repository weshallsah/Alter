// The disclaimers Alter shows. One place for the wording so every screen, test and the landing page agree.

export const DISCLAIMER_TEST_TOKENS = "tAAPL, tNVDA and tTSLA are practice stocks on Base Sepolia. They are not real shares and have no value.";
export const DISCLAIMER_ELIGIBILITY = "Tokenized stocks are only for eligible people outside the United States. Alter's practice stocks are not that product.";
// Base requires this sentence verbatim wherever tokenized stocks are mentioned. Do not reword it.
export const DISCLAIMER_COINBASE_VERBATIM = "Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S.";
export const DISCLAIMER_NO_ADVICE = "Alter gives no investment advice.";

export const TEST_STOCK_NOTE = "(testnet, not a real stock)";

const TEST_STOCKS: Readonly<Record<string, string>> = { TAAPL: "Test AAPL", TNVDA: "Test NVDA", TTSLA: "Test TSLA" };

/** True for the Base Sepolia test tokens tAAPL, tNVDA, tTSLA, by symbol. */
export const isTestStock = (symbol?: string | null): boolean => !!symbol && symbol.trim().toUpperCase() in TEST_STOCKS;

/** "tAAPL (testnet, not a real stock)" for a test token, the symbol unchanged for any other. */
export function withTestNote(symbol: string): string {
  return isTestStock(symbol) ? `${symbol} ${TEST_STOCK_NOTE}` : symbol;
}
