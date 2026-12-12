import { api } from "@/lib/client";

export interface DemoToken {
  symbol: string;
  name: string;
  address: string;
  /** The real stock's logo (Coinbase's tokenized-stock list), when the API could fetch it. */
  iconUrl?: string;
}

let demoCache: Promise<DemoToken[]> | undefined;
/** GET /demo-tokens: the test stocks Alter deployed, so nobody has to look up an address. Empty until they exist. */
export function loadDemoTokens(): Promise<DemoToken[]> {
  demoCache ??= Promise.resolve(api<{ tokens: DemoToken[] }>("/demo-tokens")).then((b) => b?.tokens ?? [], () => []);
  return demoCache;
}
export const resetDemoTokens = () => (demoCache = undefined);
