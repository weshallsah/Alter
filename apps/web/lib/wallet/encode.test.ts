import { walletAbi } from "@alter/chain/abi";
import { decodeFunctionData, encodeFunctionData, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import type { Call } from "../types";
import { encodeCall, ethToWei } from "./encode";
import { callTx, contractCallTx } from "./transactions";

const VAULT = "0x0000000000000000000000000000000000001b59";
const SAUCE = "0x0000000000000000000000000000000000120f46";
const call = (c: Partial<Call>): Call => ({ contractId: VAULT, fn: "setPaused", args: [true], gas: 100_000, label: "x", ...c });

describe("call encoding", () => {
  it("encodes setTokenAllowed exactly like viem against the AlterVault ABI", () => {
    const enc = encodeCall(call({ fn: "setTokenAllowed", args: [SAUCE, true] }));
    expect(enc.data).toBe(encodeFunctionData({ abi: walletAbi, functionName: "setTokenAllowed", args: [SAUCE, true] }));
    expect(enc.data.slice(0, 10)).toBe(toFunctionSelector("setTokenAllowed(address,bool)"));
    expect(enc.gas).toBe(100_000);
    expect(enc.valueWei).toBeNull();
    expect(decodeFunctionData({ abi: walletAbi, data: enc.data })).toEqual({ functionName: "setTokenAllowed", args: [SAUCE, true] });
  });

  it("reads uint256 args as exact decimal strings", () => {
    const enc = encodeCall(call({ fn: "setLimits", args: ["500000000000000000", "123456789012345678901"] }));
    expect(decodeFunctionData({ abi: walletAbi, data: enc.data }).args).toEqual([500000000000000000n, 123456789012345678901n]);
  });

  it("carries the payable amount for deposit in wei", () => {
    const enc = encodeCall(call({ fn: "deposit", args: [], gas: 80_000, payableEth: "0.0125" }));
    expect(enc.data).toBe(encodeFunctionData({ abi: walletAbi, functionName: "deposit" }));
    expect(enc.valueWei).toBe(12_500_000_000_000_000n);
  });

  it("refuses calls that do not match the ABI", () => {
    expect(() => encodeCall(call({ fn: "setPaused", args: [] }))).toThrow(/takes 1 arguments/);
    expect(() => encodeCall(call({ fn: "setPaused", args: ["true"] }))).toThrow(/true or false/);
    expect(() => encodeCall(call({ fn: "setLimits", args: ["1.5", "2"] }))).toThrow(/whole number/);
    expect(() => encodeCall(call({ fn: "setAgent", args: ["0x1234"] }))).toThrow(/address/);
    expect(() => encodeCall(call({ fn: "withdraw", args: ["1"], payableEth: "1" }))).toThrow(/cannot receive ETH/);
    expect(() => encodeCall(call({ gas: 0 }))).toThrow(/gas/);
  });

  it("parses ETH to wei without float error", () => {
    expect(ethToWei("0.1")).toBe(100_000_000_000_000_000n);
    expect(ethToWei("3")).toBe(3_000_000_000_000_000_000n);
    expect(ethToWei("0.000000000000000001")).toBe(1n);
    expect(() => ethToWei("0.0000000000000000001")).toThrow();
    expect(() => ethToWei("-1")).toThrow();
  });
});

describe("transactions", () => {
  it("builds a vault transaction with target, gas, calldata and value", () => {
    const c = call({ fn: "deposit", args: [], gas: 80_000, payableEth: "0.002" });
    const tx = contractCallTx(c, c.contractId);
    expect(tx).toEqual({ to: VAULT, data: encodeCall(c).data, value: 2_000_000_000_000_000n, gas: 80_000n });
  });

  it("lowercases the target of a checksummed vault address", () => {
    const mixed = "0xAbCdEf0000000000000000000000000000001B59";
    const tx = contractCallTx(call({ contractId: mixed }), mixed);
    expect(tx.to).toBe(mixed.toLowerCase());
  });
});
