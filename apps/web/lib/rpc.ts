import { createPublicClient, http, type PublicClient } from "viem";
import { baseSepolia } from "viem/chains";

/** NEXT_PUBLIC_BASE_RPC_URL, else Base Sepolia's public endpoint (reads only). */
const RPC = process.env.NEXT_PUBLIC_BASE_RPC_URL || undefined;

let client: PublicClient | undefined;
/** The browser's read-only viem client for Base Sepolia. */
export function browserClient(): PublicClient {
  client ??= createPublicClient({ chain: baseSepolia, transport: http(RPC) }) as PublicClient;
  return client;
}
