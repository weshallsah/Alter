import { decodeErrorResult, decodeEventLog, decodeFunctionData, toEventSelector, type Hex } from "viem";
import { walletAbi } from "./abi.js";
import { addressToId, mirrorGet, type Address } from "./mirror.js";
import type { VaultLog } from "./vault-events.js";

/** topic0 of AlterVault's Swapped(address indexed caller, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool byOwner). */
export const SWAPPED_TOPIC = toEventSelector("Swapped(address,address,uint256,uint256,bool)");

/** One contract result as the mirror node lists it (only the fields read here). */
export interface VaultContractResult {
  timestamp: string;
  from: string;
  hash: string;
  error_message: string | null;
  function_parameters: string;
  amount?: number;
  gas_used?: number;
}

/** A Swapped event from the vault. Amounts are raw integers: tinybar in, the token's smallest unit out. */
export interface VaultSwap {
  timestamp: string;
  caller: Address;
  tokenOut: string;
  amountIn: bigint;
  amountOut: bigint;
  byOwner: boolean;
}

/** One call to the vault, read from the chain. */
export interface VaultCall {
  /** Consensus timestamp, "seconds.nanos". */
  timestamp: string;
  /** Hedera transaction ID, "payer@seconds.nanos". Null until it has been looked up. */
  txId: string | null;
  /** True when this ran as a scheduled transaction (an approved ask). */
  scheduled: boolean;
  /** The vault function called, e.g. "swap" or "setAgent"; the 4-byte selector when it is not in the ABI. */
  fn: string;
  /** The call's arguments as strings (addresses lower-case, amounts as raw integers). */
  args: string[];
  /** Caller as a Hedera account ID when it is a long-zero address, else the EVM address. */
  from: string;
  ok: boolean;
  /** The decoded revert, e.g. "NotAgent()", or the raw data when it cannot be decoded. Null on success. */
  error: string | null;
  /** HBAR sent with the call, in tinybar. */
  valueTinybar: number;
  hash: string;
  /** The Swapped event this call emitted, if any. */
  swap: VaultSwap | null;
}

/** "0.0.5-1796466112-493098833" (mirror node) to "0.0.5@1796466112.493098833" (SDK and HashScan). */
export function mirrorTxIdToSdk(id: string): string {
  const m = /^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/.exec(id);
  return m ? `${m[1]}@${m[2]}.${m[3]}` : id;
}

/** Decode a Swapped log. Null for any other log. */
export function decodeSwapLog(log: VaultLog): VaultSwap | null {
  if (log.topics[0]?.toLowerCase() !== SWAPPED_TOPIC) return null;
  try {
    const { args } = decodeEventLog({ abi: walletAbi, eventName: "Swapped", topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex });
    const tokenOut = args.tokenOut.toLowerCase() as Address;
    return {
      timestamp: log.timestamp,
      caller: args.caller.toLowerCase() as Address,
      tokenOut: addressToId(tokenOut) ?? tokenOut,
      amountIn: args.amountIn,
      amountOut: args.amountOut,
      byOwner: args.byOwner,
    };
  } catch {
    return null;
  }
}

/** Decode one contract result: the function called and, when it reverted, the vault's error. */
export function decodeVaultCall(r: VaultContractResult, swap: VaultSwap | null = null): VaultCall {
  let fn = (r.function_parameters ?? "").slice(0, 10) || "transfer";
  let args: string[] = [];
  try {
    const d = decodeFunctionData({ abi: walletAbi, data: r.function_parameters as Hex });
    fn = d.functionName;
    args = (d.args ?? []).map((a) => String(a).toLowerCase());
  } catch {
    // not one of the vault's functions: keep the selector
  }
  let error: string | null = null;
  if (r.error_message) {
    error = r.error_message;
    if (/^0x[0-9a-f]*$/i.test(r.error_message)) {
      try {
        const d = decodeErrorResult({ abi: walletAbi, data: r.error_message as Hex });
        error = `${d.errorName}(${(d.args ?? []).map(String).join(", ")})`;
      } catch {
        // an error that is not the vault's own (for example from the router): keep the raw data
      }
    }
  }
  const from = r.from.toLowerCase();
  return {
    timestamp: r.timestamp,
    txId: null,
    scheduled: false,
    fn,
    args,
    from: addressToId(from) ?? from,
    ok: !r.error_message,
    error,
    valueTinybar: r.amount ?? 0,
    hash: r.hash,
    swap,
  };
}

const txIdCache = new Map<string, { txId: string; scheduled: boolean }>();

/** The Hedera transaction ID of the transaction at a consensus timestamp. Immutable, so cached. */
async function txAt(timestamp: string): Promise<{ txId: string; scheduled: boolean } | null> {
  const hit = txIdCache.get(timestamp);
  if (hit) return hit;
  const body = await mirrorGet<{ transactions: { transaction_id: string; scheduled?: boolean }[] }>(
    `/api/v1/transactions?timestamp=${timestamp}`,
    undefined,
    2,
  );
  const t = body.transactions[0];
  if (!t) return null;
  const value = { txId: mirrorTxIdToSdk(t.transaction_id), scheduled: Boolean(t.scheduled) };
  txIdCache.set(timestamp, value);
  return value;
}

/** topic0 of AlterVault's LimitsSet(uint256 perTradeLimit, uint256 dailyCap). */
export const LIMITS_SET_TOPIC = toEventSelector("LimitsSet(uint256,uint256)");

/** A LimitsSet event: the limits in force from `timestamp` on, in tinybar. */
export interface VaultLimits {
  timestamp: string;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

/** Decode a LimitsSet log. Null for any other log. */
export function decodeLimitsLog(log: VaultLog): VaultLimits | null {
  if (log.topics[0]?.toLowerCase() !== LIMITS_SET_TOPIC) return null;
  try {
    const { args } = decodeEventLog({ abi: walletAbi, eventName: "LimitsSet", topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex });
    return { timestamp: log.timestamp, perTradeLimit: args.perTradeLimit, dailyCap: args.dailyCap };
  } catch {
    return null;
  }
}

/** Every log the vault has emitted, newest first (all pages; the mirror node filters by topic only inside a time range). */
export async function getVaultLogs(vault: Address): Promise<VaultLog[]> {
  const out: VaultLog[] = [];
  let path: string | null = `/api/v1/contracts/${vault}/results/logs?order=desc&limit=100`;
  while (path) {
    const page: { logs: VaultLog[]; links?: { next: string | null } } = await mirrorGet(path, undefined, 2);
    out.push(...page.logs);
    path = page.links?.next ?? null;
  }
  return out;
}

/** Every Swapped event the vault emitted, newest first. */
export async function getVaultSwapLogs(vault: Address): Promise<VaultSwap[]> {
  return (await getVaultLogs(vault)).map(decodeSwapLog).filter((s): s is VaultSwap => s !== null);
}

/**
 * The vault's most recent calls, newest first: the function, caller and outcome of each,
 * its Hedera transaction ID, and the Swapped event it emitted. Read from the mirror node.
 */
export async function getVaultHistory(vault: Address, limit = 50): Promise<VaultCall[]> {
  const results: VaultContractResult[] = [];
  let path: string | null = `/api/v1/contracts/${vault}/results?order=desc&limit=${Math.min(100, limit)}`;
  while (path && results.length < limit) {
    const page: { results: VaultContractResult[]; links?: { next: string | null } } = await mirrorGet(path, undefined, 2);
    results.push(...page.results);
    path = page.links?.next ?? null;
  }
  const swaps = new Map((await getVaultSwapLogs(vault)).map((s) => [s.timestamp, s]));
  const calls = results.slice(0, limit).map((r) => decodeVaultCall(r, swaps.get(r.timestamp) ?? null));
  // Transaction IDs, four lookups at a time.
  for (let i = 0; i < calls.length; i += 4) {
    await Promise.all(
      calls.slice(i, i + 4).map(async (c) => {
        const t = await txAt(c.timestamp).catch(() => null);
        if (t) {
          c.txId = t.txId;
          c.scheduled = t.scheduled;
        }
      }),
    );
  }
  return calls;
}
