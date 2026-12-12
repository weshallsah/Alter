// STUB (stage 3): signatures from docs/watch/contract.md §2.1. Stage 4 implements.
const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export function isUsMarketHoliday(_year: number, _month: number, _day: number): boolean {
  return ni("isUsMarketHoliday");
}
export function isUsMarketOpen(_at: Date): boolean {
  return ni("isUsMarketOpen");
}
export function humanNy(_at: Date): string {
  return ni("humanNy");
}

export function realTickerOf(_symbol: string): string {
  return ni("realTickerOf");
}
export const WATCH_TICKERS = ["TSLA", "AAPL", "NVDA"] as const;
export const COMPANY_NAMES: Record<string, string> = { TSLA: "Tesla", AAPL: "Apple", NVDA: "Nvidia" };
export function nyDate(_at: Date): string {
  return ni("nyDate");
}
export interface UsSession {
  day: string;
  open: boolean;
  openAt: Date | null;
  minutesSinceOpen: number | null;
  lastCloseAt: Date;
}
export function sessionOf(_at: Date): UsSession {
  return ni("sessionOf");
}

export interface DemoToken {
  symbol: string;
  name: string;
  address: string;
}
/** The text of docs/base/deployed.json → its tokens (the body of the api's readDemoTokens, minus the file read). */
export function parseDemoTokens(_text: string): DemoToken[] {
  return ni("parseDemoTokens");
}
/** The tokens whose realTickerOf(symbol) is in WATCH_TICKERS, with that ticker. */
export function watchStocks(_tokens: readonly DemoToken[]): (DemoToken & { ticker: string })[] {
  return ni("watchStocks");
}
