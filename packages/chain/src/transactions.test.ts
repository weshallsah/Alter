import { describe, expect, it } from "vitest";
import { getTransactionResult } from "./transactions.js";

const named = (name: string) => Object.assign(new Error(name), { name });
const clientWith = (getTransactionReceipt: () => Promise<unknown>) => ({ getTransactionReceipt }) as never;

describe("getTransactionResult", () => {
  it("reads success and revert from the receipt", async () => {
    expect(await getTransactionResult("0xaa", clientWith(async () => ({ status: "success" })))).toEqual({ txId: "0xaa", status: "success" });
    expect(await getTransactionResult("0xbb", clientWith(async () => ({ status: "reverted" })))).toEqual({ txId: "0xbb", status: "reverted" });
  });
  it("is null while the node has no receipt", async () => {
    expect(await getTransactionResult("0xcc", clientWith(async () => { throw named("TransactionReceiptNotFoundError"); }))).toBeNull();
  });
  it("throws any other error", async () => {
    await expect(getTransactionResult("0xdd", clientWith(async () => { throw new Error("rpc down"); }))).rejects.toThrow("rpc down");
  });
});
