import { vi } from "vitest";
import type { Wallet } from "@/lib/wallet";

/** A wallet with no backend: every action is a vi.fn the test can drive. */
export function fakeWallet(over: Partial<Wallet> = {}): Wallet {
  return {
    account: "0.0.42",
    me: { accountId: "0.0.42", evmAddress: "0x00000000000000000000000000000000000000aa", vault: { contractId: "0.0.7001", address: "0x1234567890abcdef1234567890abcdef12345678", ownerAccountId: "0.0.42", ownerEvm: "0x00000000000000000000000000000000000000aa", deployTx: "0x", url: "https://hashscan.io/testnet/contract/0.0.7001" } },
    status: "ready",
    error: null,
    checked: true,
    configured: true,
    connect: vi.fn(),
    disconnect: vi.fn(),
    prepareSignIn: vi.fn(),
    signIn: vi.fn(),
    signCall: vi.fn(),
    signSchedule: vi.fn(),
    cancelSigning: vi.fn(),
    refresh: vi.fn(),
    ...over,
  } as Wallet;
}
