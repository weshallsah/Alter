import type { VaultCall } from "@alter/chain";
import { describe, expect, it } from "vitest";
import { consensusIso, linkHistory, type DecisionLink } from "./chain-history.js";

const call = (over: Partial<VaultCall>): VaultCall => ({
  timestamp: "1796471673.496943104",
  txId: "0.0.11733148@1796471661.304004001",
  scheduled: false,
  fn: "swap",
  args: [],
  from: "0.0.11733148",
  ok: true,
  error: null,
  valueTinybar: 0,
  hash: "0x1",
  swap: null,
  ...over,
});
const ids = { agent: "0.0.11733148", owner: "0.0.11722872" };
const tokens = new Map([["0.0.1183558", { symbol: "SAUCE", decimals: 6 }]]);
const url = (id: string) => `https://hashscan.io/testnet/transaction/${id}`;
const link = (over: Partial<DecisionLink>): DecisionLink => ({
  decisionId: 40,
  event: "evaluated",
  txId: "0.0.11733148@1796471661.304004001",
  cardId: "9f0382e8",
  cardSentence: "When SAUCE falls 0.5%…",
  ...over,
});

describe("linkHistory", () => {
  it("links an agent swap to its decision by transaction ID, with amounts in units", () => {
    const swap = { timestamp: "1796471673.496943104", caller: "0xe7" as const, tokenOut: "0.0.1183558", amountIn: 50_000_000n, amountOut: 27_928_386n, byOwner: false };
    const [item] = linkHistory([call({ swap })], [link({})], ids, tokens, url);
    expect(item).toMatchObject({
      label: "Agent swap",
      by: "agent",
      txUrl: url("0.0.11733148@1796471661.304004001"),
      swap: { symbol: "SAUCE", hbarIn: 0.5, amountOut: 27.928386 },
      decision: { id: 40, cardId: "9f0382e8" },
    });
  });

  it("links an approved ask by its consensus timestamp and shows it as the owner's", () => {
    const scheduled = call({ fn: "ownerSwap", scheduled: true, timestamp: "1796466130.469009787", txId: "0.0.11733148@1796466112.493098833" });
    const [item] = linkHistory([scheduled], [link({ decisionId: 37, event: "approved", txId: "1796466130.469009787", cardId: "2c26d38e" })], ids, tokens, url);
    expect(item).toMatchObject({ by: "owner", label: "Approved ask: owner-signed swap (scheduled)", decision: { id: 37, event: "approved", cardId: "2c26d38e" } });
  });

  it("keeps a reverted swap with its error, and owner actions with no decision", () => {
    const items = linkHistory(
      [
        call({ ok: false, error: "NotAgent()", txId: "0.0.11733148@1796466223.856214404" }),
        call({ fn: "setAgent", args: ["0x0000000000000000000000000000000000000000"], from: "0.0.11722872", txId: "0.0.11722872@1796466173.316507775" }),
      ],
      [link({ decisionId: 38, txId: "0.0.11733148@1796466223.856214404" })],
      ids,
      tokens,
      url,
    );
    expect(items[0]).toMatchObject({ ok: false, error: "NotAgent()", decision: { id: 38 } });
    expect(items[1]).toMatchObject({ label: "Agent revoked", by: "owner", decision: null });
  });

  it("converts a consensus timestamp to ISO time", () => {
    expect(consensusIso("1796471673.496943104")).toBe("2026-12-05T11:54:33.497Z");
  });
});
