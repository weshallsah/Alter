import { describe, expect, it } from "vitest";
import { blockFromPayload, blockNote } from "../chat-lib";
import { orderWords, readTradeAmount } from "./trade-block";

describe("trade block", () => {
  it("reads the amount as a plain decimal, held to what the vault holds", () => {
    expect(readTradeAmount("", 10, "ETH")).toBeNull();
    expect(readTradeAmount("2", 10, "ETH")).toEqual({ amount: "2" });
    expect(readTradeAmount(" 0.5 ", null, "SAUCE")).toEqual({ amount: "0.5" });
    expect(readTradeAmount("1e3", 10, "ETH")).toEqual({ error: "Give a plain number, like 2 or 0.5." });
    expect(readTradeAmount("0", 10, "ETH")).toEqual({ error: "The amount must be more than 0." });
    expect(readTradeAmount("11", 10, "ETH")).toMatchObject({ error: expect.stringMatching(/holds 10 ETH/) });
  });

  it("opens from the server's block event and reads back to the model", () => {
    const b = blockFromPayload({ kind: "trade", side: "buy", tokenId: "0x0000000000000000000000000000000000120f46", tokenSymbol: "SAUCE", amount: 2 }, "b1");
    expect(b).toEqual({ type: "trade", id: "b1", side: "buy", tokenId: "0x0000000000000000000000000000000000120f46", tokenSymbol: "SAUCE", amount: 2 });
    expect(blockNote(b)).toBe("(Showed a block to buy SAUCE with 2 ETH now. Not signed yet.)");
    expect(blockNote({ ...b, side: "sell", amount: 5, done: { txIds: ["x"], amount: "5" } } as typeof b)).toBe(
      "(Showed a block to sell 5 SAUCE now. The owner signed a sale of 5 SAUCE.)",
    );
  });

  it("reads back a trade the agent made, and says what the agent is doing while it works", () => {
    const b = blockFromPayload({ kind: "trade", side: "buy", tokenId: "0x0000000000000000000000000000000000120f46", tokenSymbol: "SAUCE", amount: 2 }, "b2");
    expect(blockNote({ ...b, done: { txIds: ["x"], amount: "2", by: "agent" } } as typeof b)).toBe(
      "(Showed a block to buy SAUCE with 2 ETH now. The agent made a buy with 2 ETH.)",
    );
    const order = { id: "o", txId: null, error: null };
    expect(orderWords(null)).toBeNull();
    expect(orderWords({ ...order, status: "pending" })).toMatch(/Handed to the agent/);
    expect(orderWords({ ...order, status: "unknown" })).toMatch(/Waiting for Base Sepolia/);
    expect(orderWords({ ...order, status: "done" })).toBeNull();
  });
});
