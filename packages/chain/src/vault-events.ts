import { toEventSelector } from "viem";
import { addressToId, mirrorGet, type Address } from "./mirror.js";

/** topic0 of AlterVault's TokenAllowedSet(address indexed token, bool allowed). */
export const TOKEN_ALLOWED_SET_TOPIC = toEventSelector("TokenAllowedSet(address,bool)");

export interface VaultLog {
  timestamp: string;
  index: number;
  topics: string[];
  data: string;
}

/** Consensus timestamp "seconds.nanos" compared exactly (no float rounding). */
const tsKey = (ts: string) => {
  const [sec = "0", nanos = "0"] = ts.split(".");
  return BigInt(sec) * 1_000_000_000n + BigInt(nanos.padEnd(9, "0"));
};

/**
 * Fold TokenAllowedSet logs into the set of token addresses the vault currently
 * allows: the latest event for each token wins. Logs may come in any order.
 */
export function allowlistFromLogs(logs: VaultLog[]): Address[] {
  const sorted = logs
    .filter((l) => l.topics[0]?.toLowerCase() === TOKEN_ALLOWED_SET_TOPIC && l.topics[1])
    .sort((a, b) => {
      const d = tsKey(a.timestamp) - tsKey(b.timestamp);
      return d !== 0n ? (d < 0n ? -1 : 1) : a.index - b.index;
    });
  const state = new Map<Address, boolean>();
  for (const l of sorted) {
    const token = `0x${l.topics[1]!.slice(-40)}`.toLowerCase() as Address;
    state.set(token, BigInt(l.data === "0x" || l.data === "" ? 0 : l.data) !== 0n);
  }
  return [...state].filter(([, allowed]) => allowed).map(([token]) => token);
}

/**
 * Every TokenAllowedSet log the vault has emitted, read from the mirror node (all pages).
 * The mirror node filters by topic only inside a timestamp range, so this reads all
 * of the vault's logs and filters here.
 */
export async function getTokenAllowedLogs(vault: Address): Promise<VaultLog[]> {
  const logs: VaultLog[] = [];
  let path: string | null = `/api/v1/contracts/${vault}/results/logs?order=asc&limit=100`;
  while (path) {
    const page: { logs: VaultLog[]; links?: { next: string | null } } = await mirrorGet(path, undefined, 2);
    logs.push(...page.logs.filter((l) => l.topics[0]?.toLowerCase() === TOKEN_ALLOWED_SET_TOPIC));
    path = page.links?.next ?? null;
  }
  return logs;
}

/**
 * The vault's on-chain token allowlist as Hedera token IDs, rebuilt from its
 * TokenAllowedSet events. Tokens that are not long-zero addresses are returned as addresses.
 */
export async function getVaultAllowlist(vault: Address): Promise<string[]> {
  return allowlistFromLogs(await getTokenAllowedLogs(vault)).map((a) => addressToId(a) ?? a);
}
