/** Inlined at build time, so production bundles drop the dev signer entirely. */
export const devSignerOn = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEV_SIGNER === "1";

export const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? "";

/** True when some signer can run: the dev signer, or WalletConnect with a project ID. */
export const walletConfigured = devSignerOn || wcProjectId.length > 0;

export const NOT_CONFIGURED = "Wallet connect isn't set up on this server yet.";

/** Base Sepolia, the only chain Alter signs on. */
export const BASE_CHAIN_ID = Number(process.env.NEXT_PUBLIC_BASE_CHAIN_ID ?? 84532);

/** Block explorer base URL (no trailing slash). Web-local so the bundle stays free of node-only code. */
const basescanBase = () => (process.env.NEXT_PUBLIC_BASESCAN_URL || "https://sepolia.basescan.org").replace(/\/$/, "");
export const basescanAddress = (address: string) => `${basescanBase()}/address/${address}`;
export const basescanTx = (hash: string) => `${basescanBase()}/tx/${hash}`;
export const basescanToken = (address: string) => `${basescanBase()}/token/${address}`;
