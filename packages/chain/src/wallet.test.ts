import { encodeErrorResult } from "viem";
import { describe, expect, it } from "vitest";
import { walletAbi } from "./abi.js";
import { clearTokenCache } from "./tokens.js";
import { decodeRevert, deployWallet, isTokenAllowed, normalizeKey, readWallet, sendWalletTx, vaultVersion } from "./wallet.js";
import { AGENT, fakeClient, OWNER, TOKEN, VAULT } from "./__testing__/fake-client.js";

const overLimit = encodeErrorResult({ abi: walletAbi, errorName: "OverPerTradeLimit", args: [3n * 10n ** 17n, 2n * 10n ** 17n] });
const notAgent = encodeErrorResult({ abi: walletAbi, errorName: "NotAgent" });

describe("normalizeKey", () => {
  it("accepts a 32-byte key with or without 0x and rejects the rest", () => {
    const hex = "ab".repeat(32);
    expect(normalizeKey(hex)).toBe(`0x${hex}`);
    expect(normalizeKey(` 0x${hex.toUpperCase()} `)).toBe(`0x${hex}`);
    expect(() => normalizeKey("0x1234")).toThrow(/32-byte/);
    expect(() => normalizeKey("")).toThrow();
  });
});

describe("decodeRevert", () => {
  it("decodes a custom error from error data anywhere in the cause chain", () => {
    expect(decodeRevert({ cause: { cause: { data: overLimit } } })).toBe("OverPerTradeLimit(300000000000000000, 200000000000000000)");
    expect(decodeRevert({ data: { data: notAgent } })).toBe("NotAgent()");
  });
  it("decodes the standard Error(string)", () => {
    const data = "0x08c379a0" + "20".padStart(64, "0") + "0f".padStart(64, "0") + Buffer.from("INSUFFICIENT_OU").toString("hex").padEnd(64, "0");
    expect(decodeRevert({ data })).toBe("Error(INSUFFICIENT_OU)");
  });
  it("returns the raw data for an unknown error, the reason from a message, and undefined otherwise", () => {
    expect(decodeRevert({ data: "0xdeadbeef00" })).toBe("0xdeadbeef00");
    expect(decodeRevert(new Error("execution reverted with the following reason:\nUNKNOWN_REASON\n\nDetails"))).toBe("UNKNOWN_REASON");
    expect(decodeRevert(new Error("network down"))).toBeUndefined();
    expect(decodeRevert(undefined)).toBeUndefined();
  });
  it("does not loop on a cyclic cause chain", () => {
    const a: { cause?: unknown } = {};
    a.cause = a;
    expect(decodeRevert(a)).toBeUndefined();
  });
});

/** A wallet client that records what it was asked to send. */
const fakeWallet = (send: () => Promise<`0x${string}`>) => {
  const sent: Record<string, unknown>[] = [];
  return {
    sent,
    account: { address: AGENT },
    sendTransaction: async (tx: Record<string, unknown>) => (sent.push(tx), send()),
    deployContract: async (a: Record<string, unknown>) => (sent.push(a), send()),
  } as never as Parameters<typeof sendWalletTx>[0] & { sent: Record<string, unknown>[] };
};
const HASH = `0x${"11".repeat(32)}` as const;
const receiptClient = (receipt: () => Promise<unknown>, extra: Record<string, unknown> = {}) =>
  ({ waitForTransactionReceipt: receipt, ...extra }) as never;

describe("sendWalletTx", () => {
  it("encodes the call, sends it with gas and value, and reports success", async () => {
    const wallet = fakeWallet(async () => HASH);
    const out = await sendWalletTx(wallet, VAULT, "deposit", [], { gas: 100_000n, value: 10n ** 15n, client: receiptClient(async () => ({ status: "success" })) });
    expect(out).toEqual({ ok: true, txId: HASH, status: "success" });
    expect(wallet.sent[0]).toMatchObject({ to: VAULT, data: "0xd0e30db0", value: 10n ** 15n, gas: 100_000n });
  });

  it("returns a mined revert with its decoded reason, not a throw", async () => {
    const client = receiptClient(async () => ({ status: "reverted" }), {
      getTransaction: async () => ({ from: AGENT, to: VAULT, input: "0x", value: 0n, blockNumber: 5n }),
      call: async () => {
        throw { cause: { data: overLimit } };
      },
    });
    const out = await sendWalletTx(fakeWallet(async () => HASH), VAULT, "swap", [TOKEN, 1n, 1n], { client });
    expect(out).toEqual({ ok: false, txId: HASH, status: "reverted", revert: "OverPerTradeLimit(300000000000000000, 200000000000000000)" });
  });

  it("returns a revert found while estimating gas, before anything was sent", async () => {
    const out = await sendWalletTx(fakeWallet(async () => { throw { cause: { data: notAgent } }; }), VAULT, "swap", [TOKEN, 1n, 1n], { client: receiptClient(async () => ({})) });
    expect(out).toEqual({ ok: false, txId: "", status: "reverted", revert: "NotAgent()" });
  });

  it("throws a failure to send that is not a revert", async () => {
    await expect(sendWalletTx(fakeWallet(async () => { throw new Error("insufficient funds"); }), VAULT, "deposit", [], { client: receiptClient(async () => ({})) })).rejects.toThrow(/insufficient funds/);
  });

  it("reports UNKNOWN with the hash when the receipt never comes", async () => {
    const out = await sendWalletTx(fakeWallet(async () => HASH), VAULT, "deposit", [], { client: receiptClient(async () => { throw new Error("timed out waiting for the receipt"); }) });
    expect(out).toMatchObject({ ok: false, txId: HASH, status: "UNKNOWN", error: expect.stringMatching(/timed out/) });
  });
});

describe("deployWallet", () => {
  const args = { bytecode: "0x6080" as const, owner: OWNER as `0x${string}`, agent: AGENT as `0x${string}`, router: "0x00000000000000000000000000000000000000e1" as const, weth: "0x4200000000000000000000000000000000000006" as const, perTradeLimit: 1n, dailyCap: 2n };
  it("deploys with the six constructor arguments and returns the lowercase address", async () => {
    const wallet = fakeWallet(async () => HASH);
    const client = receiptClient(async () => ({ status: "success", contractAddress: "0x00000000000000000000000000000000000000AB", blockNumber: 77n }));
    const out = await deployWallet(wallet, args, client);
    expect(out).toEqual({ contractId: "0x00000000000000000000000000000000000000ab", address: "0x00000000000000000000000000000000000000ab", txHash: HASH, blockNumber: 77n });
    expect(wallet.sent[0]!.args).toEqual([OWNER, AGENT, args.router, args.weth, 1n, 2n]);
  });
  it("throws when the deploy reverts", async () => {
    await expect(deployWallet(fakeWallet(async () => HASH), args, receiptClient(async () => ({ status: "reverted" })))).rejects.toThrow(/failed/);
  });
});

describe("reading a vault", () => {
  it("reads its state, its ETH balance and the balance of every allowlisted token", async () => {
    clearTokenCache();
    const client = fakeClient({
      latest: 500n,
      deployBlock: 1n,
      balances: { [VAULT]: 3n * 10n ** 16n },
      tokenBalances: { [`${TOKEN}:${VAULT}`]: 7_000n },
      vaultState: { owner: OWNER, agent: AGENT, paused: false, perTradeLimit: 2n * 10n ** 17n, dailyCap: 5n * 10n ** 17n, spentToday: 10n ** 16n, allowedToken: true, version: 2n },
      logs: [{ address: VAULT, blockNumber: 50n, logIndex: 0, transactionHash: "0x1", eventName: "TokenAllowedSet", args: { token: TOKEN, allowed: true } }],
    });
    expect(await readWallet(VAULT as `0x${string}`, { client })).toEqual({
      address: VAULT,
      contractId: VAULT,
      owner: OWNER,
      agent: AGENT,
      paused: false,
      perTradeLimit: 2n * 10n ** 17n,
      dailyCap: 5n * 10n ** 17n,
      spentToday: 10n ** 16n,
      balance: 3n * 10n ** 16n,
      tokens: [{ tokenId: TOKEN, balance: 7_000n }],
    });
    expect(await isTokenAllowed(VAULT as `0x${string}`, TOKEN as `0x${string}`, client)).toBe(true);
    expect(await vaultVersion(VAULT as `0x${string}`, client)).toBe(2);
  });
});
