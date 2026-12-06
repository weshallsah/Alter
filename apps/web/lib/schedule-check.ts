import { walletAbi } from "@alter/chain/abi";
import { proto } from "@hiero-ledger/proto";
import { bytesToHex, decodeFunctionData, toFunctionSelector } from "viem";
import { MIRROR_URL } from "./wallet/config";
const OWNER_SWAP = toFunctionSelector("ownerSwap(address,uint256,uint256)");
const OWNER_SELL = toFunctionSelector("ownerSell(address,uint256,uint256)");
/** Mirrors OWNER_SWAP_MAX_GAS in @alter/core: the most gas a scheduled ownerSwap may ask for. */
export const OWNER_SWAP_MAX_GAS = 500_000;
/** Mirrors OWNER_SELL_MAX_GAS in @alter/core: a sell goes through HTS several times and needs about 1.7M gas. */
export const OWNER_SELL_MAX_GAS = 2_000_000;
/** The most a scheduled call may let Hedera charge its payer in fees: 5 HBAR. */
export const SCHEDULE_MAX_FEE_TINYBAR = 500_000_000n;

/** What the scheduled transaction body actually holds. */
export interface DecodedSchedule {
  kind: string;
  /** "0.0.N" when the call names the contract by number, else null. */
  contractNum: string | null;
  /** Lower-case 0x address when the call names the contract by EVM address, else null. */
  contractEvm: string | null;
  gas: number;
  payableTinybar: bigint;
  /** The most the scheduled body lets Hedera charge its payer. */
  maxFeeTinybar: bigint;
  selector: string | null;
  fn: string | null;
  /** The token bought (ownerSwap) or sold (ownerSell). */
  tokenOut: string | null;
  /** Tinybars spent for a buy; token units sold for a sell. */
  amountIn: bigint | null;
  /** Least tokens back for a buy; least tinybars back for a sell. */
  minAmountOut: bigint | null;
}

export interface ScheduleExpect {
  vault: { contractId: string; address: string };
  /** The signed-in owner's account, who must pay for the scheduled call. */
  owner: string;
  /** Token ID ("0.0.N") or EVM address the ask shows. */
  tokenOut: string;
  /** "sell" for an ownerSell ask; absent for an ownerSwap buy. */
  side?: "sell";
  /** Tinybars spent for a buy; token units sold for a sell (null when they could not be worked out). */
  amountIn: bigint | null;
  minAmountOut: bigint | null;
}

const toNum = (v: unknown) => (v == null ? 0 : typeof v === "number" ? v : Number(String(v)));
const toBig = (v: unknown) => (v == null ? 0n : BigInt(String(v)));

/** "0.0.15058" -> "0x0000000000000000000000000000000000003ad2". */
export function longZero(id: string): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(id);
  if (!m) return null;
  return `0x${BigInt(m[1]!).toString(16).padStart(8, "0")}${BigInt(m[2]!).toString(16).padStart(16, "0")}${BigInt(m[3]!).toString(16).padStart(16, "0")}`;
}

const asAddress = (idOrAddress: string) => (/^0x[0-9a-fA-F]{40}$/.test(idOrAddress) ? idOrAddress.toLowerCase() : longZero(idOrAddress));

export const toTinybar = (hbar: number) => BigInt(Math.round(hbar * 1e8));

/** 1.5 tokens with 8 decimals -> 150000000n; the inverse of how the worker records a sale's size. */
export const toUnits = (tokens: number, decimals: number) => BigInt(Math.round(tokens * 10 ** decimals));

/** Decodes the mirror node's `transaction_body` (base64 SchedulableTransactionBody). Reads the proto directly: the SDK drops a contract's EVM address. */
export function decodeSchedule(base64: string): DecodedSchedule {
  const body = proto.SchedulableTransactionBody.decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  const kind = body.data ?? "unknown";
  const empty: DecodedSchedule = { kind, contractNum: null, contractEvm: null, gas: 0, payableTinybar: 0n, maxFeeTinybar: toBig(body.transactionFee), selector: null, fn: null, tokenOut: null, amountIn: null, minAmountOut: null };
  const call = body.contractCall;
  if (kind !== "contractCall" || !call) return empty;
  const id = call.contractID as proto.ContractID | null | undefined;
  const byEvm = id?.contract === "evmAddress" && id.evmAddress && id.evmAddress.length === 20;
  const out: DecodedSchedule = {
    ...empty,
    contractNum: id && !byEvm ? `${toNum(id.shardNum)}.${toNum(id.realmNum)}.${toNum(id.contractNum)}` : null,
    contractEvm: byEvm ? bytesToHex(id!.evmAddress!).toLowerCase() : null,
    gas: toNum(call.gas),
    payableTinybar: toBig(call.amount),
  };
  const data = call.functionParameters ? bytesToHex(call.functionParameters) : "0x";
  if (data.length < 10) return out;
  out.selector = data.slice(0, 10);
  try {
    const d = decodeFunctionData({ abi: walletAbi, data });
    out.fn = d.functionName;
    if (d.functionName === "ownerSwap" || d.functionName === "ownerSell") {
      const [token, amount, min] = d.args as readonly [string, bigint, bigint];
      out.tokenOut = token.toLowerCase();
      out.amountIn = amount;
      out.minAmountOut = min;
    }
  } catch {
    // Not an AlterVault function: fn stays null and the check refuses it.
  }
  return out;
}

const hbarOf = (tinybar: bigint) => String(Number(tinybar) / 1e8);

/** Each way the schedule differs from what Alter shows, or can't be signed as it stands; empty means it matches. */
export function checkSchedule(d: DecodedSchedule, e: ScheduleExpect, s: Omit<MirrorSchedule, "transaction_body">): string[] {
  const problems: string[] = [];
  if (s.deleted) problems.push("It was deleted on Hedera.");
  if (s.executed_timestamp) problems.push("Hedera already ran it.");
  if (s.payer_account_id !== e.owner) problems.push(s.payer_account_id ? `It charges ${s.payer_account_id}, not your account ${e.owner}.` : "Hedera doesn't say who pays for it.");
  if (d.kind !== "contractCall") return [...problems, `It is a ${d.kind} transaction, not a call to your vault.`];
  const vaultEvm = e.vault.address.toLowerCase();
  const onVault =
    (d.contractNum !== null && d.contractNum === e.vault.contractId) ||
    (d.contractEvm !== null && (d.contractEvm === vaultEvm || d.contractEvm === longZero(e.vault.contractId)));
  if (!onVault) problems.push("It calls a contract that is not your vault.");
  const sell = e.side === "sell";
  const want = sell ? "ownerSell" : "ownerSwap";
  if (d.selector !== (sell ? OWNER_SELL : OWNER_SWAP) || d.fn !== want) problems.push(`It is not an ${want} call.`);
  if (d.payableTinybar !== 0n) problems.push("It sends HBAR with the call.");
  const maxGas = sell ? OWNER_SELL_MAX_GAS : OWNER_SWAP_MAX_GAS;
  if (d.gas > maxGas) problems.push(`It asks for ${d.gas.toLocaleString("en-US")} gas, above the ${maxGas.toLocaleString("en-US")} Alter allows.`);
  if (d.maxFeeTinybar > SCHEDULE_MAX_FEE_TINYBAR) problems.push(`It lets Hedera charge you up to ${hbarOf(d.maxFeeTinybar)} HBAR in fees, above the ${hbarOf(SCHEDULE_MAX_FEE_TINYBAR)} HBAR Alter allows.`);
  if (d.fn === want) {
    if (d.tokenOut !== asAddress(e.tokenOut)) problems.push(sell ? "It sells a different token." : "It buys a different token.");
    if (e.amountIn === null || d.amountIn !== e.amountIn) problems.push(sell ? "It sells a different amount." : "It spends a different amount.");
    if (e.minAmountOut === null || d.minAmountOut !== e.minAmountOut) problems.push("It accepts a different minimum.");
  }
  return problems;
}

export interface MirrorSchedule {
  transaction_body: string;
  deleted?: boolean;
  executed_timestamp?: string | null;
  payer_account_id?: string | null;
}

/** Reads the schedule from the testnet mirror node. */
export async function fetchSchedule(scheduleId: string, get: typeof fetch = fetch): Promise<MirrorSchedule> {
  if (!/^\d+\.\d+\.\d+$/.test(scheduleId)) throw new Error("That schedule ID is not valid.");
  const res = await get(`${MIRROR_URL}/api/v1/schedules/${scheduleId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not read the schedule from Hedera (HTTP ${res.status}).`);
  const body = (await res.json()) as MirrorSchedule;
  if (typeof body?.transaction_body !== "string") throw new Error("Hedera returned the schedule without its transaction.");
  return body;
}

/** Token decimals from the mirror node, or null when they can't be read. */
export async function fetchDecimals(tokenId: string, get: typeof fetch = fetch): Promise<number | null> {
  if (!/^\d+\.\d+\.\d+$/.test(tokenId)) return null;
  try {
    const res = await get(`${MIRROR_URL}/api/v1/tokens/${tokenId}`, { cache: "force-cache" });
    if (!res.ok) return null;
    const d = Number(((await res.json()) as { decimals?: string | number }).decimals);
    return Number.isInteger(d) && d >= 0 && d <= 36 ? d : null;
  } catch {
    return null;
  }
}

/** 123450000n with 8 decimals -> "1.2345". */
export function unitsText(units: bigint, decimals: number): string {
  if (decimals === 0) return units.toString();
  const s = units.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}
