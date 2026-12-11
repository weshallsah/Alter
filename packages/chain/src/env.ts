import { createPublicClient, http, type Chain, type PublicClient } from "viem";
import { baseSepolia } from "viem/chains";

/** A lowercase-or-checksummed EVM address. Accounts, vaults and tokens are all addresses on Base. */
export type Address = `0x${string}`;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
}

/** The one chain Alter runs on: Base Sepolia, chain id 84532. */
export const chain: Chain = baseSepolia;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

// Configuration read at call time (never at import), so changing the environment takes effect on the next call:
//   BASE_RPC_URL           the JSON-RPC endpoint. Default: the public Base Sepolia one.
//   BASE_LOGS_MAX_RANGE    blocks per eth_getLogs request (see logs.ts). Default 200, what the public endpoint allows;
//                          set it to 10000 or more with a provider that accepts wider ranges. A provider error that
//                          names a smaller maximum is honoured automatically.
//   BASE_CHAIN_ID, BASESCAN_URL, V2_ROUTER, WETH   see .env.example.

/** BASE_RPC_URL; the public Base Sepolia endpoint when unset (reads only; it limits eth_getLogs to a small block range). */
export const rpcUrl = (): string => process.env.BASE_RPC_URL || chain.rpcUrls.default.http[0]!;

/** A read-only viem client. Every function here takes an optional client so tests can pass a fake. */
export type ChainClient = PublicClient;
const createClient = (url: string): ChainClient => createPublicClient({ chain, transport: http(url) }) as ChainClient;

let cached: { url: string; client: ChainClient } | undefined;
/** The shared public client for BASE_RPC_URL. */
export function publicClient(): ChainClient {
  const url = rpcUrl();
  if (!cached || cached.url !== url) cached = { url, client: createClient(url) };
  return cached.client;
}

/** Alter is Base Sepolia only. Every entry point that can sign calls this first. Throws when BASE_CHAIN_ID names another chain. */
export function assertBaseSepolia(env: Record<string, string | undefined> = process.env): void {
  const id = env.BASE_CHAIN_ID ?? String(BASE_SEPOLIA_CHAIN_ID);
  if (id !== String(BASE_SEPOLIA_CHAIN_ID)) throw new Error(`BASE_CHAIN_ID is "${id}". Alter only runs on Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}).`);
}

/** Block explorer base URL: BASESCAN_URL, else Base Sepolia's. */
export const basescanUrl = (): string => (process.env.BASESCAN_URL || "https://sepolia.basescan.org").replace(/\/$/, "");
export const basescanTx = (hash: string) => `${basescanUrl()}/tx/${hash}`;
export const basescanAddress = (address: string) => `${basescanUrl()}/address/${address}`;
export const basescanToken = (address: string) => `${basescanUrl()}/token/${address}`;
