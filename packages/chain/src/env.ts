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

export const HASHSCAN = "https://hashscan.io/testnet";
export const hashscanTx = (txId: string) => `${HASHSCAN}/transaction/${txId}`;
export const hashscanContract = (idOrAddress: string) => `${HASHSCAN}/contract/${idOrAddress}`;
export const hashscanAccount = (id: string) => `${HASHSCAN}/account/${id}`;
export const hashscanTopic = (id: string) => `${HASHSCAN}/topic/${id}`;
