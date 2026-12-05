import type { Network } from "@alter/core";

/**
 * SaucerSwap IDs per network, from https://docs.saucerswap.finance/developers/contracts.md
 * (read 2026-12-05). Read-only use: history and prices. Signing stays testnet only.
 */
export interface NetworkConfig {
  mirror: string;
  /** V1 (constant-product) routers: current first, then deprecated and fee-enabled ones. */
  v1Routers: string[];
  v1Factory: string;
  /** WHBAR token IDs: current first, then the legacy one. Both are written "HBAR" in a Trade. */
  whbarTokens: string[];
}

export const NETWORKS: Record<Network, NetworkConfig> = {
  testnet: {
    mirror: "https://testnet.mirrornode.hedera.com",
    v1Routers: ["0.0.19264", "0.0.2230930", "0.0.4652955"],
    v1Factory: "0.0.9959",
    whbarTokens: ["0.0.15058", "0.0.2230359"],
  },
  mainnet: {
    mirror: "https://mainnet.mirrornode.hedera.com",
    v1Routers: ["0.0.3045981", "0.0.1461860", "0.0.1062787", "0.0.6755814"],
    v1Factory: "0.0.1062784",
    whbarTokens: ["0.0.1456986", "0.0.1062664"],
  },
};
