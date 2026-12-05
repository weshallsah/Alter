import { walletAbi } from "@alter/chain/abi";
import { ContractExecuteTransaction, Hbar, ScheduleSignTransaction, Transaction } from "@hiero-ledger/sdk";
import { decodeFunctionData, encodeFunctionData, toFunctionSelector, toHex } from "viem";
import { describe, expect, it } from "vitest";
import type { Call } from "../types";
import { encodeCall, hbarToTinybar } from "./encode";
import { contractExecuteTx, freezeForPayer, scheduleSignTx } from "./transactions";

const VAULT = "0.0.7001";
const SAUCE = "0x0000000000000000000000000000000000120f46";
const call = (c: Partial<Call>): Call => ({ contractId: VAULT, fn: "setPaused", args: [true], gas: 150_000, label: "x", ...c });

describe("call encoding", () => {
  it("encodes setTokenAllowed exactly like viem against the AlterVault ABI", () => {
    const enc = encodeCall(call({ fn: "setTokenAllowed", args: [SAUCE, true], gas: 1_000_000 }));
    expect(toHex(enc.data)).toBe(encodeFunctionData({ abi: walletAbi, functionName: "setTokenAllowed", args: [SAUCE, true] }));
    expect(toHex(enc.data).slice(0, 10)).toBe(toFunctionSelector("setTokenAllowed(address,bool)"));
    expect(enc.gas).toBe(1_000_000);
    expect(enc.payableTinybar).toBeNull();
    expect(decodeFunctionData({ abi: walletAbi, data: toHex(enc.data) })).toEqual({ functionName: "setTokenAllowed", args: [SAUCE, true] });
  });

  it("reads uint256 args as exact decimal strings", () => {
    const enc = encodeCall(call({ fn: "setLimits", args: ["500000000", "123456789012345678901"] }));
    expect(decodeFunctionData({ abi: walletAbi, data: toHex(enc.data) }).args).toEqual([500000000n, 123456789012345678901n]);
  });

  it("carries the payable amount for deposit in tinybars", () => {
    const enc = encodeCall(call({ fn: "deposit", args: [], gas: 80_000, payableHbar: "12.5" }));
    expect(toHex(enc.data)).toBe(encodeFunctionData({ abi: walletAbi, functionName: "deposit" }));
    expect(enc.payableTinybar).toBe(1_250_000_000n);
  });

  it("refuses calls that do not match the ABI", () => {
    expect(() => encodeCall(call({ fn: "setPaused", args: [] }))).toThrow(/takes 1 arguments/);
    expect(() => encodeCall(call({ fn: "setPaused", args: ["true"] }))).toThrow(/true or false/);
    expect(() => encodeCall(call({ fn: "setLimits", args: ["1.5", "2"] }))).toThrow(/whole number/);
    expect(() => encodeCall(call({ fn: "setAgent", args: ["0.0.1234"] }))).toThrow(/EVM address/);
    expect(() => encodeCall(call({ fn: "withdraw", args: ["1"], payableHbar: "1" }))).toThrow(/cannot receive HBAR/);
    expect(() => encodeCall(call({ gas: 0 }))).toThrow(/gas/);
  });

  it("parses HBAR without float error", () => {
    expect(hbarToTinybar("0.1")).toBe(10_000_000n);
    expect(hbarToTinybar("3")).toBe(300_000_000n);
    expect(hbarToTinybar("0.00000001")).toBe(1n);
    expect(() => hbarToTinybar("0.000000001")).toThrow();
    expect(() => hbarToTinybar("-1")).toThrow();
  });
});

describe("transactions", () => {
  it("builds a ContractExecuteTransaction with contract, gas, calldata and payable amount", () => {
    const c = call({ fn: "deposit", args: [], gas: 80_000, payableHbar: "2" });
    const tx = freezeForPayer(contractExecuteTx(c, c.contractId), "0.0.5005");
    const back = Transaction.fromBytes(tx.toBytes()) as ContractExecuteTransaction;
    expect(back).toBeInstanceOf(ContractExecuteTransaction);
    expect(back.contractId?.toString()).toBe(VAULT);
    expect(back.gas?.toNumber()).toBe(80_000);
    expect(back.payableAmount?.toTinybars().toString()).toBe(new Hbar(2).toTinybars().toString());
    expect(toHex(back.functionParameters!)).toBe(toHex(encodeCall(c).data));
    expect(back.transactionId?.accountId?.toString()).toBe("0.0.5005");
    expect(back.nodeAccountIds?.length).toBeGreaterThan(0);
  });

  it("builds a ScheduleSignTransaction for the schedule", () => {
    const tx = freezeForPayer(scheduleSignTx("0.0.9009"), "0.0.5005");
    const back = Transaction.fromBytes(tx.toBytes()) as ScheduleSignTransaction;
    expect(back).toBeInstanceOf(ScheduleSignTransaction);
    expect(back.scheduleId?.toString()).toBe("0.0.9009");
  });
});
