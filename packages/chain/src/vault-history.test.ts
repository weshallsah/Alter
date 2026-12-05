import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionData } from "viem";
import { describe, expect, it } from "vitest";
import { walletAbi } from "./abi.js";
import { decodeLimitsLog, decodeSwapLog, decodeVaultCall, mirrorTxIdToSdk, SWAPPED_TOPIC } from "./vault-history.js";

const SAUCE = "0x0000000000000000000000000000000000120f46";
const AGENT = "0xe7c2ba03432c3a472a6cea669cf8edc2505c468d";

describe("mirrorTxIdToSdk", () => {
  it("turns the mirror node's form into the SDK and HashScan form", () => {
    expect(mirrorTxIdToSdk("0.0.11733148-1796466112-493098833")).toBe("0.0.11733148@1796466112.493098833");
    expect(mirrorTxIdToSdk("0.0.1@2.3")).toBe("0.0.1@2.3");
  });
});

describe("decodeSwapLog", () => {
  it("reads a Swapped event", () => {
    const topics = encodeEventTopics({ abi: walletAbi, eventName: "Swapped", args: { caller: AGENT, tokenOut: SAUCE } });
    const data = encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "bool" }], [50_000_000n, 27_928_386n, false]);
    expect(topics[0]).toBe(SWAPPED_TOPIC);
    expect(decodeSwapLog({ timestamp: "1.2", index: 0, topics: topics as string[], data })).toEqual({
      timestamp: "1.2",
      caller: AGENT,
      tokenOut: "0.0.1183558",
      amountIn: 50_000_000n,
      amountOut: 27_928_386n,
      byOwner: false,
    });
  });

  it("ignores other events", () => {
    const topics = encodeEventTopics({ abi: walletAbi, eventName: "AgentChanged", args: { agent: AGENT } });
    expect(decodeSwapLog({ timestamp: "1.2", index: 0, topics: topics as string[], data: "0x" })).toBeNull();
  });
});

describe("decodeVaultCall", () => {
  const base = { timestamp: "1796466356.578893917", from: "0x0000000000000000000000000000000000b3089c", hash: "0xabc", amount: 0 };

  it("names the function and decodes the vault's revert", () => {
    const call = decodeVaultCall({
      ...base,
      function_parameters: encodeFunctionData({ abi: walletAbi, functionName: "swap", args: [SAUCE, 50_000_000n, 1n] }),
      error_message: encodeErrorResult({ abi: walletAbi, errorName: "NotAgent" }),
    });
    expect(call).toMatchObject({ fn: "swap", from: "0.0.11733148", ok: false, error: "NotAgent()" });
    expect(call.args).toEqual([SAUCE, "50000000", "1"]);
  });

  it("reads a successful owner call and its arguments", () => {
    const call = decodeVaultCall({
      ...base,
      function_parameters: encodeFunctionData({ abi: walletAbi, functionName: "setAgent", args: ["0x0000000000000000000000000000000000000000"] }),
      error_message: null,
    });
    expect(call).toMatchObject({ fn: "setAgent", ok: true, error: null, args: ["0x0000000000000000000000000000000000000000"] });
  });

  it("keeps an error it cannot decode as raw data", () => {
    const call = decodeVaultCall({ ...base, function_parameters: "0x12345678", error_message: "0xdeadbeef" });
    expect(call).toMatchObject({ fn: "0x12345678", ok: false, error: "0xdeadbeef" });
  });
});

describe("decodeLimitsLog", () => {
  it("reads a LimitsSet event", () => {
    const topics = encodeEventTopics({ abi: walletAbi, eventName: "LimitsSet" });
    const data = encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [200_000_000n, 1_000_000_000n]);
    expect(decodeLimitsLog({ timestamp: "1.2", index: 0, topics: topics as string[], data })).toEqual({
      timestamp: "1.2",
      perTradeLimit: 200_000_000n,
      dailyCap: 1_000_000_000n,
    });
  });
});
