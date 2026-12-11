import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { checkCall } from "./check-call";
import { callTx, contractCallTx } from "./transactions";

const VAULT = "0x0000000000000000000000000000000000001b59";
const OLD = "0x0000000000000000000000000000000000001f40";
const OTHER = "0x000000000000000000000000000000000000029a";
const SAUCE = "0x0000000000000000000000000000000000120f46";
const pause = { contractId: VAULT, fn: "setPaused", args: [true], gas: 100_000, label: "Pause" };

describe("checkCall", () => {
  it("passes a valid call on the vault", () => {
    expect(checkCall(pause, VAULT)).toEqual(pause);
  });

  it("refuses a call on another contract", () => {
    expect(() => checkCall({ ...pause, contractId: OTHER }, VAULT)).toThrow(`This call is for ${OTHER}, not your vault ${VAULT}, so it wasn't signed.`);
  });

  it("refuses when there is no vault to compare with", () => {
    expect(() => checkCall(pause, null)).toThrow(/vault isn't ready/);
  });

  it("refuses calls outside the schema: unknown functions, bad gas, extra shapes", () => {
    expect(() => checkCall({ ...pause, fn: "selfdestruct" }, VAULT)).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, gas: -1 }, VAULT)).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, args: [{ evil: 1 }] }, VAULT)).toThrow(/can't show you plainly/);
  });

  it("takes a trade the owner asked for in the chat, on their own vault, within its gas cap", () => {
    const swap = { contractId: VAULT, fn: "ownerSwap", args: [SAUCE, "200000000000000", "39600000"], gas: 500_000, label: "Buy SAUCE" };
    expect(checkCall(swap, VAULT).fn).toBe("ownerSwap");
    expect(checkCall({ ...swap, fn: "ownerSell" }, VAULT).fn).toBe("ownerSell");
    expect(() => checkCall({ ...swap, gas: 500_001 }, VAULT)).toThrow(/can't show you plainly.*\(gas: The gas limit is higher than this call ever needs\)\. If Alter was just updated, reload the page\./);
    expect(() => checkCall({ ...swap, contractId: OTHER }, VAULT)).toThrow(/not your vault/);
  });

  it("compares vault addresses without regard to case", () => {
    expect(checkCall(pause, VAULT.toUpperCase().replace("0X", "0x")).contractId).toBe(VAULT);
  });

  it("guards the transaction builder too", () => {
    expect(() => contractCallTx({ ...pause, contractId: OTHER }, VAULT)).toThrow(/not your vault/);
    expect(contractCallTx(pause, VAULT).to).toBe(VAULT);
  });
});

describe("moving into a new vault", () => {
  const deposit = { contractId: OLD, fn: "depositToken", args: [SAUCE, "2500000"], gas: 100_000, label: "Put 2.5 SAUCE into your new vault" };

  it("signs on the old vault only while it is one of the expected vaults", () => {
    expect(checkCall(pause, [OLD, VAULT])).toEqual(pause);
    expect(() => checkCall(pause, [OLD, undefined])).toThrow(new RegExp(`not your vault ${OLD}`));
  });

  it("turns a token deposit into an ERC-20 transfer into that vault, and nowhere else", () => {
    const tx = callTx(deposit, [OLD]);
    expect(tx.to).toBe(SAUCE);
    expect(tx.value).toBe(0n);
    expect(decodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]), data: tx.data }).args).toEqual([OLD, 2_500_000n]);
    expect(() => callTx({ ...deposit, contractId: OTHER }, [OLD])).toThrow(/not your vault/);
    expect(() => callTx({ ...deposit, args: [SAUCE, "0"] }, [OLD])).toThrow(/can't show you plainly/);
    expect(() => contractCallTx(deposit, OLD)).toThrow(/ERC-20 transfer, not a vault call/);
  });

  it("encodes a token withdrawal from the vault as a contract call", () => {
    const w = { contractId: VAULT, fn: "withdrawToken", args: [SAUCE, "2500000"], gas: 150_000, label: "Take" };
    expect(callTx(w, [OLD, VAULT]).to).toBe(VAULT);
  });
});
