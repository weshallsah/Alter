import { describe, expect, it } from "vitest";
import { checkCall } from "./check-call";
import { ContractExecuteTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { callTx, contractExecuteTx, tokenIdOf } from "./transactions";

const pause = { contractId: "0.0.7001", fn: "setPaused", args: [true], gas: 100_000, label: "Pause" };

describe("checkCall", () => {
  it("passes a valid call on the vault", () => {
    expect(checkCall(pause, "0.0.7001")).toEqual(pause);
  });

  it("refuses a call on another contract", () => {
    expect(() => checkCall({ ...pause, contractId: "0.0.666" }, "0.0.7001")).toThrow("This call is for 0.0.666, not your vault 0.0.7001, so it wasn't signed.");
  });

  it("refuses when there is no vault to compare with", () => {
    expect(() => checkCall(pause, null)).toThrow(/vault isn't ready/);
  });

  it("refuses calls outside the schema: unknown functions, bad gas, extra shapes", () => {
    expect(() => checkCall({ ...pause, fn: "selfdestruct" }, "0.0.7001")).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, gas: -1 }, "0.0.7001")).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, args: [{ evil: 1 }] }, "0.0.7001")).toThrow(/can't show you plainly/);
  });

  it("takes a trade the owner asked for in the chat, on their own vault, within its gas cap", () => {
    const swap = { contractId: "0.0.7001", fn: "ownerSwap", args: ["0x0000000000000000000000000000000000120f46", "200000000", "39600000"], gas: 500_000, label: "Buy SAUCE" };
    expect(checkCall(swap, "0.0.7001").fn).toBe("ownerSwap");
    expect(checkCall({ ...swap, fn: "ownerSell" }, "0.0.7001").fn).toBe("ownerSell");
    expect(() => checkCall({ ...swap, gas: 500_001 }, "0.0.7001")).toThrow(/can't show you plainly.*\(gas: The gas limit is higher than this call ever needs\)\. If Alter was just updated, reload the page\./);
    expect(() => checkCall({ ...swap, contractId: "0.0.666" }, "0.0.7001")).toThrow(/not your vault/);
  });

  it("guards the transaction builder too", () => {
    expect(() => contractExecuteTx({ ...pause, contractId: "0.0.666" }, "0.0.7001")).toThrow(/not your vault/);
    expect(contractExecuteTx(pause, "0.0.7001").contractId?.toString()).toBe("0.0.7001");
  });
});

describe("moving into a new vault", () => {
  const deposit = { contractId: "0.0.8000", fn: "depositToken", args: ["0x0000000000000000000000000000000000120f46", "2500000"], gas: 1, label: "Put 2.5 SAUCE into your new vault" };

  it("signs on the old vault only while it is one of the expected vaults", () => {
    expect(checkCall(pause, ["0.0.8000", "0.0.7001"])).toEqual(pause);
    expect(() => checkCall(pause, ["0.0.8000", undefined])).toThrow(/not your vault 0.0.8000/);
  });

  it("turns a token deposit into a transfer from the payer into that vault, and nowhere else", () => {
    expect(tokenIdOf(deposit.args[0]!)).toBe("0.0.1183558");
    const tx = callTx(deposit, ["0.0.8000"], "0.0.42") as TransferTransaction;
    expect(tx).toBeInstanceOf(TransferTransaction);
    const moves = tx.tokenTransfers.get("0.0.1183558")!;
    expect(moves.get("0.0.42")!.toString()).toBe("-2500000");
    expect(moves.get("0.0.8000")!.toString()).toBe("2500000");
    expect(() => callTx({ ...deposit, contractId: "0.0.666" }, ["0.0.8000"], "0.0.42")).toThrow(/not your vault/);
    expect(() => callTx({ ...deposit, args: [deposit.args[0], "0"] }, ["0.0.8000"], "0.0.42")).toThrow(/can't show you plainly/);
    expect(() => contractExecuteTx(deposit, "0.0.8000")).toThrow(/transfer, not a contract call/);
  });

  it("encodes a token withdrawal from the vault as a contract call", () => {
    const w = { contractId: "0.0.7001", fn: "withdrawToken", args: ["0x0000000000000000000000000000000000120f46", "2500000"], gas: 200_000, label: "Take" };
    expect(callTx(w, ["0.0.8000", "0.0.7001"], "0.0.42")).toBeInstanceOf(ContractExecuteTransaction);
  });
});
