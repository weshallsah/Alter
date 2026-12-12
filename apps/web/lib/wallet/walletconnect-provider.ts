import { BASE_CHAIN_ID, BASE_RPC_URL } from "./config";

/** WalletConnect lets the owner use any wallet (Rainbow, Trust, a phone wallet) by QR code. The keys still stay in that wallet. */
export const WC_MISSING = "WalletConnect needs NEXT_PUBLIC_WC_PROJECT_ID (free at dashboard.reown.com)";

/** The Reown project id from the environment, or "" when the build was made without one. Never invented. */
export const wcProjectId = (): string => (process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? "").trim();

/** The slice of an EIP-1193 provider the backend uses, plus the session end hook WalletConnect adds. */
export interface WcProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  disconnect?(): Promise<void>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
}

/**
 * Builds the WalletConnect provider for Base Sepolia only. The library loads here, on demand, so it is not in the first bundle.
 * `eth_requestAccounts` opens the QR modal (enable) and resolves with the accounts the wallet approved.
 */
export async function createWalletConnectProvider(): Promise<WcProvider> {
  const projectId = wcProjectId();
  if (!projectId) throw new Error(WC_MISSING);
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const wc = await EthereumProvider.init({
    projectId,
    chains: [BASE_CHAIN_ID],
    optionalChains: [BASE_CHAIN_ID],
    showQrModal: true,
    rpcMap: { [BASE_CHAIN_ID]: BASE_RPC_URL },
    metadata: { name: "Alter", description: "Alter: an agent that trades stocks from a vault you own.", url: origin, icons: [] },
  });
  return {
    request: (args) => (args.method === "eth_requestAccounts" ? wc.enable() : (wc.request(args as never) as Promise<unknown>)),
    disconnect: () => wc.disconnect(),
    on: (event, listener) => wc.on(event as never, listener as never),
  };
}
