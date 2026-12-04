import { decodeFunctionResult, encodeFunctionData, type Abi, type Hex } from "viem";
import { mirrorUrl } from "./env.js";

export type Address = `0x${string}`;

/** Hedera entity ID "0.0.x" as its long-zero EVM address. */
export function idToAddress(id: string): Address {
  const m = /^0\.0\.(\d+)$/.exec(id);
  if (!m) throw new Error(`"${id}" is not a Hedera ID in 0.0.x format`);
  return `0x${BigInt(m[1]!).toString(16).padStart(40, "0")}`;
}

export async function mirrorGet<T>(path: string): Promise<T> {
  const res = await fetch(`${mirrorUrl()}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new MirrorError(res.status, `mirror node GET ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export class MirrorError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Read-only contract call through the mirror node (no key, no fee). */
export async function ethCall(to: Address, data: Hex): Promise<Hex> {
  const res = await fetch(`${mirrorUrl()}/api/v1/contracts/call`, {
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

export async function readContract(to: Address, abi: Abi, functionName: string, args: unknown[] = []): Promise<unknown> {
  const data = encodeFunctionData({ abi, functionName, args });
  return decodeFunctionResult({ abi, functionName, data: await ethCall(to, data) });
}

export interface AccountInfo {
  account: string;
  evm_address: Address;
  balance: { balance: number; tokens?: { token_id: string; balance: number }[] };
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

export interface TokenInfo {
  tokenId: string;
  address: Address;
  symbol: string;
  decimals: number;
}

const tokenCache = new Map<string, TokenInfo>();
export async function getToken(tokenId: string): Promise<TokenInfo> {
  const hit = tokenCache.get(tokenId);
  if (hit) return hit;
  const body = await mirrorGet<{ symbol: string; decimals: string }>(`/api/v1/tokens/${tokenId}`);
  const info = { tokenId, address: idToAddress(tokenId), symbol: body.symbol, decimals: Number(body.decimals) };
  tokenCache.set(tokenId, info);
  return info;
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
