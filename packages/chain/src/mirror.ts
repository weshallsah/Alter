import { decodeFunctionResult, encodeFunctionData, type Abi, type Hex } from "viem";
import type { Network } from "@alter/core";
import { mirrorUrl } from "./env.js";
import { NETWORKS } from "./networks.js";

export type Address = `0x${string}`;

/** Hedera entity ID "0.0.x" as its long-zero EVM address. */
export function idToAddress(id: string): Address {
  const m = /^0\.0\.(\d+)$/.exec(id);
  if (!m) throw new Error(`"${id}" is not a Hedera ID in 0.0.x format`);
  return `0x${BigInt(m[1]!).toString(16).padStart(40, "0")}`;
}

/** Mirror node base URL: the env one (testnet) when no network is given. */
export const mirrorBase = (network?: Network) => (network ? NETWORKS[network].mirror : mirrorUrl());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET from the mirror node. `retries` > 0 retries 429, 5xx and timeouts with a growing pause. */
export async function mirrorGet<T>(path: string, network?: Network, retries = 0): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${mirrorBase(network)}${path}`, { signal: AbortSignal.timeout(10_000) });
    } catch (err) {
      if (attempt >= retries) throw err;
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (res.ok) return (await res.json()) as T;
    if (attempt >= retries || (res.status !== 429 && res.status < 500)) {
      throw new MirrorError(res.status, `mirror node GET ${path}: HTTP ${res.status}`);
    }
    await sleep(500 * 2 ** attempt);
  }
}

export class MirrorError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Read-only contract call through the mirror node (no key, no fee). */
export async function ethCall(to: Address, data: Hex, network?: Network): Promise<Hex> {
  const res = await fetch(`${mirrorBase(network)}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, data, block: "latest" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new MirrorError(res.status, `mirror node contract call to ${to}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: Hex };
  if (!body.result || body.result === "0x") throw new Error(`mirror node contract call to ${to} returned no data`);
  return body.result;
}

export async function readContract(
  to: Address,
  abi: Abi,
  functionName: string,
  args: unknown[] = [],
  network?: Network,
): Promise<unknown> {
  const data = encodeFunctionData({ abi, functionName, args });
  return decodeFunctionResult({ abi, functionName, data: await ethCall(to, data, network) });
}

export interface AccountInfo {
  account: string;
  evm_address: Address;
  /** Null for contracts and keyless accounts; `_type` is ED25519, ECDSA_SECP256K1 or ProtobufEncoded (key lists). */
  key?: { _type: string; key: string } | null;
  balance: { balance: number; tokens?: { token_id: string; balance: number }[] };
  /** -1: unlimited automatic token associations; 0: none; N: up to N. */
  max_automatic_token_associations?: number;
}

/** Accepts 0.0.x or an EVM address. Works for accounts and contracts. */
export const getAccount = (idOrAddress: string) => mirrorGet<AccountInfo>(`/api/v1/accounts/${idOrAddress}`);

/** Balance of one HTS token in its smallest unit. 0 if the account is not associated. */
export async function getTokenBalance(accountIdOrAddress: string, tokenId: string): Promise<bigint> {
  const body = await mirrorGet<{ tokens: { token_id: string; balance: number }[] }>(
    `/api/v1/accounts/${accountIdOrAddress}/tokens?token.id=${tokenId}`,
  );
  return BigInt(body.tokens[0]?.balance ?? 0);
}

/**
 * Whether a transfer of `tokenId` to the account can land: it is associated with the token already, or it
 * associates new tokens on its own. A limited number of automatic associations is taken as room left.
 */
export async function canReceiveToken(accountId: string, tokenId: string): Promise<boolean> {
  const body = await mirrorGet<{ tokens: { token_id: string }[] }>(`/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`);
  if (body.tokens.length > 0) return true;
  const auto = (await getAccount(accountId)).max_automatic_token_associations ?? 0;
  return auto !== 0;
}

export interface TokenInfo {
  tokenId: string;
  address: Address;
  symbol: string;
  decimals: number;
}

const tokenCache = new Map<string, TokenInfo>();
export async function getToken(tokenId: string, network?: Network): Promise<TokenInfo> {
  const key = `${network ?? ""}:${tokenId}`;
  const hit = tokenCache.get(key);
  if (hit) return hit;
  const body = await mirrorGet<{ symbol: string; decimals: string }>(`/api/v1/tokens/${tokenId}`, network, network ? 2 : 0);
  const info = { tokenId, address: idToAddress(tokenId), symbol: body.symbol, decimals: Number(body.decimals) };
  tokenCache.set(key, info);
  return info;
}

/** Long-zero EVM address back to "0.0.x". Null for a real (non long-zero) EVM address. */
export function addressToId(address: string): string | null {
  const m = /^0x0{24}([0-9a-f]{16})$/i.exec(address);
  return m ? `0.0.${BigInt(`0x${m[1]}`)}` : null;
}

/** Mirror consensus timestamp "seconds.nanos" as an ISO string (millisecond precision). */
export function consensusToIso(ts: string): string {
  const [sec, nanos = "0"] = ts.split(".");
  return new Date(Number(sec) * 1000 + Math.floor(Number(nanos.padEnd(9, "0")) / 1e6)).toISOString();
}

/** The mirror node's "0.0.1-1700000000-000000001" as "0.0.1@1700000000.000000001". */
export function txIdFromMirror(mirrorTxId: string): string {
  const m = /^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/.exec(mirrorTxId);
  return m ? `${m[1]}@${m[2]}.${m[3]}` : mirrorTxId;
}

/** "0.0.1@1700000000.000000001" as the mirror node writes it: "0.0.1-1700000000-000000001". */
export function txIdForMirror(txId: string): string {
  const [payer, time] = txId.split("@");
  if (!payer || !time) return txId;
  return `${payer}-${time.replace(".", "-")}`;
}

export interface ContractResult {
  result: string;
  error_message: string | null;
  gas_used: number;
  call_result: Hex | null;
}

/** The mirror node lags consensus by a few seconds, so this retries on 404. */
export async function getContractResult(txId: string, attempts = 8): Promise<ContractResult | null> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await mirrorGet<ContractResult>(`/api/v1/contracts/results/${txIdForMirror(txId)}`);
    } catch (err) {
      if (!(err instanceof MirrorError) || err.status !== 404) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return null;
}
