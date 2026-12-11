import type { Address } from "viem";

/** Base Sepolia, the only chain Alter signs on. */
export const BASE_CHAIN_ID = 84532;

/** Block explorer base URL (no trailing slash). Web-local so the bundle stays free of node-only code. */
export const basescanRoot = () => (process.env.NEXT_PUBLIC_BASESCAN_URL || "https://sepolia.basescan.org").replace(/\/$/, "");
export const basescanAddress = (address: string) => `${basescanRoot()}/address/${address}`;
export const basescanTx = (hash: string) => `${basescanRoot()}/tx/${hash}`;
export const basescanToken = (address: string) => `${basescanRoot()}/token/${address}`;

/** The only chain Alter signs on, as the wallet spells it. */
export const BASE_CHAIN_HEX = "0x14a34";
export const BASE_RPC_URL = process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://sepolia.base.org";

/** Base's canonical WETH predeploy; overridable like the router. */
export const WETH_ADDRESS = (process.env.NEXT_PUBLIC_WETH || "0x4200000000000000000000000000000000000006") as Address;
/** The Uniswap V2 router a new vault swaps through. Set NEXT_PUBLIC_V2_ROUTER (same value as the api's V2_ROUTER). */
export const V2_ROUTER_ADDRESS = (process.env.NEXT_PUBLIC_V2_ROUTER || "") as Address | "";
