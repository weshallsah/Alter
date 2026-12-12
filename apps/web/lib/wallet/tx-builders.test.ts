import { CALL_GAS_CAPS } from "@alter/core";
import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { walletAbi } from "@alter/chain/abi";
import { callTx } from "./transactions";
import { vaultDeployArgs } from "./vault-deploy";

const VAULT = "0x0000000000000000000000000000000000001b59";
const TOKEN = "0x00000000000000000000000000000000000000c3";
const SPENDER = "0x00000000000000000000000000000000000000d4";
const call = (fn: keyof typeof CALL_GAS_CAPS, args: (string | boolean)[], extra: object = {}) => ({ contractId: VAULT, fn, args, gas: CALL_GAS_CAPS[fn], label: fn, ...extra });
const lowerDeep = (v: unknown): unknown => (typeof v === "string" ? v.toLowerCase() : Array.isArray(v) ? v.map(lowerDeep) : v);
const decode = (data: `0x${string}`) => {
  const d = decodeFunctionData({ abi: walletAbi, data });
  return { functionName: d.functionName, args: lowerDeep(d.args ?? []) as unknown[] };
};

describe("owner transaction builders", () => {
  it("deposit sends ETH with the call, under the gas cap", () => {
    const t = callTx(call("deposit", [], { payableEth: "0.005" }), VAULT);
    expect(t.to).toBe(VAULT);
    expect(t.value).toBe(5_000_000_000_000_000n);
    expect(t.gas).toBe(100_000n);
    expect(decode(t.data).functionName).toBe("deposit");
  });

  it("withdraw", () => {
    const t = callTx(call("withdraw", ["1000"]), VAULT);
    expect(decode(t.data)).toMatchObject({ functionName: "withdraw", args: [1000n] });
    expect(t.value).toBe(0n);
  });

  it("setLimits", () => {
    const t = callTx(call("setLimits", ["200000000000000", "2000000000000000"]), VAULT);
    expect(decode(t.data)).toMatchObject({ functionName: "setLimits", args: [200_000_000_000_000n, 2_000_000_000_000_000n] });
    expect(t.gas).toBe(BigInt(CALL_GAS_CAPS.setLimits));
  });

  it("setTokenAllowed (allowlist)", () => {
    const t = callTx(call("setTokenAllowed", [TOKEN, true]), VAULT);
    expect(decode(t.data)).toMatchObject({ functionName: "setTokenAllowed", args: [TOKEN, true] });
  });

  it("ownerSwap and ownerSell use the 500,000 cap", () => {
    expect(callTx(call("ownerSwap", [TOKEN, "1", "1"], { payableEth: undefined }), VAULT).gas).toBe(500_000n);
    expect(callTx(call("ownerSell", [TOKEN, "1", "1"]), VAULT).gas).toBe(500_000n);
  });

  it("setPaused and setAgent (revoke and restore)", () => {
    expect(decode(callTx(call("setPaused", [true]), VAULT).data).functionName).toBe("setPaused");
    const zero = "0x0000000000000000000000000000000000000000";
    expect(decode(callTx(call("setAgent", [zero]), VAULT).data)).toMatchObject({ functionName: "setAgent", args: [zero] });
    expect(decode(callTx(call("setAgent", [SPENDER]), VAULT).data)).toMatchObject({ functionName: "setAgent" });
  });

  it("withdrawToken", () => {
    expect(callTx(call("withdrawToken", [TOKEN, "5"]), VAULT).gas).toBe(150_000n);
  });

  it("depositToken is an ERC-20 transfer into the vault, from the owner's wallet", () => {
    const t = callTx(call("depositToken", [TOKEN, "42"]), VAULT);
    expect(t.to).toBe(TOKEN);
    expect(lowerDeep(decodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]), data: t.data }).args)).toEqual([VAULT, 42n]);
  });

  it("refuses a call over its gas cap, on another vault, or malformed, so nothing reaches the wallet", () => {
    expect(() => callTx(call("deposit", [], { payableEth: "1", gas: 100_001 }), VAULT)).toThrow(/nothing was signed/);
    expect(() => callTx(call("setPaused", [true]), SPENDER)).toThrow(/not your vault/);
    expect(() => callTx({ fn: "selfdestruct" }, VAULT)).toThrow(/nothing was signed/);
  });
});

describe("vault deploy arguments", () => {
  const ok = { agent: "0x00000000000000000000000000000000000000A1", perTradeEth: "0.0002", dailyEth: "0.002", router: "0x00000000000000000000000000000000000000b2" };
  it("converts limits to wei, lowercases addresses and defaults WETH to Base's", () => {
    expect(vaultDeployArgs(ok)).toEqual({
      agent: "0x00000000000000000000000000000000000000a1",
      router: "0x00000000000000000000000000000000000000b2",
      weth: "0x4200000000000000000000000000000000000006",
      perTradeLimit: 200_000_000_000_000n,
      dailyCap: 2_000_000_000_000_000n,
    });
  });
  it("refuses a missing agent or router, a daily cap under the per-trade limit, and junk amounts", () => {
    expect(() => vaultDeployArgs({ ...ok, agent: null })).toThrow(/agent/);
    expect(() => vaultDeployArgs({ ...ok, router: "" })).toThrow(/router/);
    expect(() => vaultDeployArgs({ ...ok, dailyEth: "0.0001" })).toThrow(/at least/);
    expect(() => vaultDeployArgs({ ...ok, perTradeEth: "1e-3" })).toThrow(/not an ETH amount/);
    expect(() => vaultDeployArgs({ ...ok, perTradeEth: "0" })).toThrow(/above 0/);
  });
});
