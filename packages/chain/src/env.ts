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

const KNOWN_NETWORKS = ["testnet", "mainnet", "previewnet"] as const;

/**
 * HEDERA_NETWORK and HEDERA_MIRROR_NODE_URL must name the same network, or the app would sign on one
 * network and read balances, prices and history from another. The mirror URL's host must name exactly
 * one network (testnet.mirrornode.hedera.com, mainnet-public.mirrornode.hedera.com, ...); a host that
 * names none cannot be checked and is refused too. Returns the error to show, or null when they agree.
 */
export function networkConfigError(env: NodeJS.ProcessEnv = process.env): string | null {
  const network = (env.HEDERA_NETWORK || "testnet").trim();
  const rawMirror = (env.HEDERA_MIRROR_NODE_URL || "https://testnet.mirrornode.hedera.com").trim();
  const fix = "Set HEDERA_NETWORK and HEDERA_MIRROR_NODE_URL in .env to the same network, e.g. HEDERA_NETWORK=testnet with HEDERA_MIRROR_NODE_URL=https://testnet.mirrornode.hedera.com.";
  if (!(KNOWN_NETWORKS as readonly string[]).includes(network)) return `HEDERA_NETWORK is "${network}", which is not one of ${KNOWN_NETWORKS.join(", ")}. ${fix}`;
  let host: string;
  try {
    host = new URL(rawMirror).hostname.toLowerCase();
  } catch {
    return `HEDERA_MIRROR_NODE_URL "${rawMirror}" is not a URL. ${fix}`;
  }
  const named = KNOWN_NETWORKS.filter((n) => host.split(/[.-]/).includes(n));
  if (named.length !== 1) return `HEDERA_MIRROR_NODE_URL "${rawMirror}" does not name one network in its host, so it cannot be checked against HEDERA_NETWORK="${network}". ${fix}`;
  if (named[0] !== network) return `HEDERA_NETWORK is "${network}" but HEDERA_MIRROR_NODE_URL "${rawMirror}" is a ${named[0]} mirror node. ${fix}`;
  return null;
}

/** Stop a process at startup when the network and the mirror node disagree (see networkConfigError). */
export function assertNetworkConfig(env: NodeJS.ProcessEnv = process.env): void {
  const error = networkConfigError(env);
  if (error) throw new Error(error);
}

/** The configured network name (HEDERA_NETWORK). Signing still requires testnet (assertTestnet). */
export const networkName = (): string => (process.env.HEDERA_NETWORK || "testnet").trim();

/** Demo mode (ALTER_DEMO=1): only then may seeded or sample data reach the app, and it is labelled. */
export const demoMode = (): boolean => ["1", "true", "on", "yes"].includes((process.env.ALTER_DEMO ?? "").trim().toLowerCase());

/** The message a demo-only script stops with when ALTER_DEMO is off. */
export const demoModeOffMessage = (what: string): string =>
  `${what} needs demo mode, and ALTER_DEMO is off.\n` +
  `The owner's history is seeded demo data, which the app hides unless ALTER_DEMO=1: with it off, GET /habits finds 0 habits and arming answers 404.\n` +
  `Add this line to .env, restart the api and worker, and run again:\n\n  ALTER_DEMO=1\n`;

/** Stop a demo-only script (seeding, gate run) with a clear message when demo mode is off. */
export function requireDemoMode(what: string): void {
  if (!demoMode()) throw new Error(demoModeOffMessage(what));
}

/** HashScan base for a network: HASHSCAN_URL (default https://hashscan.io) plus the network name. */
export const hashscanBase = (network: string = networkName()) =>
  `${(process.env.HASHSCAN_URL || "https://hashscan.io").replace(/\/$/, "")}/${network}`;
export const hashscanTx = (txId: string, network?: string) => `${hashscanBase(network)}/transaction/${txId}`;
export const hashscanContract = (idOrAddress: string) => `${hashscanBase()}/contract/${idOrAddress}`;
export const hashscanAccount = (id: string) => `${hashscanBase()}/account/${id}`;
export const hashscanTopic = (id: string) => `${hashscanBase()}/topic/${id}`;
export const hashscanSchedule = (id: string) => `${hashscanBase()}/schedule/${id}`;
