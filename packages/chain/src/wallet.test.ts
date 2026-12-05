import { Client, ContractExecuteTransaction, type TransactionResponse } from "@hashgraph/sdk";
import type { Abi } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { walletAbi } from "./abi.js";
import { sendContractTx, TX_STATUS_UNKNOWN } from "./wallet.js";

const WALLET = "0x00000000000000000000000000000000000a0001";
const TOKEN = "0x0000000000000000000000000000000000120f46";
const TX_ID = "0.0.500@1796450000.000000001";

// No network: execute is replaced, so nothing is ever submitted.
function submitted(getReceipt: () => Promise<unknown>) {
  const response = { transactionId: { toString: () => TX_ID }, getReceipt } as unknown as TransactionResponse;
  return vi.spyOn(ContractExecuteTransaction.prototype, "execute").mockResolvedValue(response);
}

describe("sendContractTx", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the txId with an unknown status when the receipt times out", async () => {
    submitted(async () => {
      throw new Error("timeout exceeded");
    });
    const out = await sendContractTx({} as Client, WALLET, walletAbi as Abi, "swap", [TOKEN, 100_000_000n, 1n]);
    expect(out).toEqual({ ok: false, txId: TX_ID, status: TX_STATUS_UNKNOWN, error: "timeout exceeded" });
  });

  it("returns the receipt status when the receipt comes", async () => {
    submitted(async () => ({ status: { toString: () => "SUCCESS" } }));
    const out = await sendContractTx({} as Client, WALLET, walletAbi as Abi, "swap", [TOKEN, 100_000_000n, 1n]);
    expect(out).toEqual({ ok: true, txId: TX_ID, status: "SUCCESS" });
  });

  it("still throws when the transaction was never submitted", async () => {
    vi.spyOn(ContractExecuteTransaction.prototype, "execute").mockRejectedValue(new Error("INSUFFICIENT_PAYER_BALANCE"));
    await expect(sendContractTx({} as Client, WALLET, walletAbi as Abi, "swap", [TOKEN, 100_000_000n, 1n])).rejects.toThrow(/INSUFFICIENT/);
  });
});
