/** Inlined at build time, so production bundles drop the dev signer entirely. */
export const devSignerOn = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEV_SIGNER === "1";

export const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? "";

/** True when some signer can run: the dev signer, or WalletConnect with a project ID. */
export const walletConfigured = devSignerOn || wcProjectId.length > 0;

export const NOT_CONFIGURED = "Wallet connect isn't set up on this server yet.";

/** CAIP-10 form the wallet methods expect. Alter signs on testnet only. */
export const signerAccountId = (accountId: string) => `hedera:testnet:${accountId}`;

/** The testnet mirror node: Alter reads schedules, tokens and contract results from it. */
export const MIRROR_URL = "https://testnet.mirrornode.hedera.com";

export const hashscanAccount = (accountId: string) => `https://hashscan.io/testnet/account/${accountId}`;
export const hashscanTx = (txId: string) => `https://hashscan.io/testnet/transaction/${txId}`;
