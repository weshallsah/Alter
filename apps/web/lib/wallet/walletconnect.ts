import type { WalletBackend } from "./backend";

/**
 * The real-wallet backend (WalletConnect, eip155:84532). Not wired up yet: @reown/appkit alone has no EVM
 * adapter installed (@reown/appkit-adapter-wagmi or -ethers would be needed), and Alter adds no new package.
 * The smallest addition that makes this work is `@walletconnect/ethereum-provider`: `EthereumProvider.init({ projectId,
 * chains: [84532], showQrModal: true })`, then `request({ method: "personal_sign" | "eth_sendTransaction" })`.
 * Until then every call fails with a clear message, and the dev signer is the only signer.
 */
export const WALLETCONNECT_NOT_AVAILABLE =
  "Real wallet connect is not configured in this build: it needs the @walletconnect/ethereum-provider package. Use the dev signer for now.";

export async function createWalletConnectBackend(_projectId: string): Promise<WalletBackend> {
  const unavailable = async (): Promise<never> => {
    throw new Error(WALLETCONNECT_NOT_AVAILABLE);
  };
  return {
    restore: async () => null,
    connect: unavailable,
    disconnect: async () => {},
    signMessage: unavailable,
    execute: unavailable,
  };
}
