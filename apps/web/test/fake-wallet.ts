import { vi } from "vitest";
import type { Wallet } from "@/lib/wallet";

/** A wallet with no backend: every action is a vi.fn the test can drive. */
export function fakeWallet(over: Partial<Wallet> = {}): Wallet {
  return {
    account: "0x000000000000000000000000000000000000002a",
    me: { accountId: "0x000000000000000000000000000000000000002a", evmAddress: "0x00000000000000000000000000000000000000aa", vault: { contractId: "0x0000000000000000000000000000000000001b59", address: "0x1234567890abcdef1234567890abcdef12345678", ownerAccountId: "0x000000000000000000000000000000000000002a", ownerEvm: "0x00000000000000000000000000000000000000aa", deployTx: "0x", url: "https://sepolia.basescan.org/address/0x0000000000000000000000000000000000001b59" } },
    status: "ready",
    error: null,
    checked: true,
    configured: true,
    connect: vi.fn(),
    disconnect: vi.fn(),
    prepareSignIn: vi.fn(),
    signIn: vi.fn(),
    signCall: vi.fn(),
    cancelSigning: vi.fn(),
    refresh: vi.fn(),
    ...over,
  } as Wallet;
}
