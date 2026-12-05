/**
 * Load the repo-root .env for local runs. Variables already set in the
 * environment win, and a missing file is fine (Docker passes env directly).
 */
export function loadRootEnv(): void {
  try {
    process.loadEnvFile(new URL("../../../.env", import.meta.url));
  } catch {
    // no .env file
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
}

/** Alter is testnet only. Every entry point that can sign calls this first. */
export function assertTestnet(): void {
  const network = process.env.HEDERA_NETWORK ?? "testnet";
  if (network !== "testnet") throw new Error(`HEDERA_NETWORK is "${network}". Alter only runs on testnet.`);
  const mirror = mirrorUrl();
  if (!mirror.includes("testnet")) throw new Error("HEDERA_MIRROR_NODE_URL is not a testnet URL.");
}

export function mirrorUrl(): string {
  return (process.env.HEDERA_MIRROR_NODE_URL || "https://testnet.mirrornode.hedera.com").replace(/\/$/, "");
}

/** The configured network name (HEDERA_NETWORK). Signing still requires testnet (assertTestnet). */
export const networkName = (): string => (process.env.HEDERA_NETWORK || "testnet").trim();

/** Demo mode (ALTER_DEMO=1): only then may seeded or sample data reach the app, and it is labelled. */
export const demoMode = (): boolean => ["1", "true", "on", "yes"].includes((process.env.ALTER_DEMO ?? "").trim().toLowerCase());

/** HashScan base for a network: HASHSCAN_URL (default https://hashscan.io) plus the network name. */
export const hashscanBase = (network: string = networkName()) =>
  `${(process.env.HASHSCAN_URL || "https://hashscan.io").replace(/\/$/, "")}/${network}`;
export const hashscanTx = (txId: string, network?: string) => `${hashscanBase(network)}/transaction/${txId}`;
export const hashscanContract = (idOrAddress: string) => `${hashscanBase()}/contract/${idOrAddress}`;
export const hashscanAccount = (id: string) => `${hashscanBase()}/account/${id}`;
export const hashscanTopic = (id: string) => `${hashscanBase()}/topic/${id}`;
export const hashscanSchedule = (id: string) => `${hashscanBase()}/schedule/${id}`;
