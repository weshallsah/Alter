import { describe, expect, it } from "vitest";
import { topLevelTx, txWithMemo, type MirrorTxRecord } from "./transactions.js";

const memo = (text: string) => btoa(text);
const txs: MirrorTxRecord[] = [
  { transaction_id: "0.0.500-1700000000-000000001", result: "SUCCESS", nonce: 1, memo_base64: memo("alter intent a") },
  { transaction_id: "0.0.500-1700000000-000000001", result: "CONTRACT_REVERT_EXECUTED", nonce: 0, memo_base64: memo("alter intent a") },
  { transaction_id: "0.0.777-1700000001-000000001", result: "SUCCESS", nonce: 0, memo_base64: memo("alter intent b") },
  { transaction_id: "0.0.500-1700000002-000000001", result: "SUCCESS", nonce: 0, scheduled: true, memo_base64: memo("alter intent b") },
];

describe("mirror transaction picks", () => {
  it("reads the top-level transaction, not its child or a scheduled one", () => {
    expect(topLevelTx(txs, "0.0.500-1700000000-000000001")?.result).toBe("CONTRACT_REVERT_EXECUTED");
    expect(topLevelTx(txs, "0.0.500-1700000009-000000001")).toBeUndefined();
  });

  it("finds a memo only on the payer's own top-level transaction", () => {
    expect(txWithMemo(txs, "0.0.500", "alter intent a")?.result).toBe("CONTRACT_REVERT_EXECUTED");
    expect(txWithMemo(txs, "0.0.500", "alter intent b")).toBeUndefined();
    expect(txWithMemo(txs, "0.0.777", "alter intent b")?.transaction_id).toBe("0.0.777-1700000001-000000001");
    expect(txWithMemo(txs, "0.0.500", "alter intent")).toBeUndefined();
  });
});
