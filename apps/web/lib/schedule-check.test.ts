import { ContractId, Hbar, TransferTransaction } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { encodeScheduled, ownerSwapBody, VAULT } from "@/test/schedule-fixture";
import { checkSchedule, decodeSchedule, fetchSchedule, longZero, toTinybar, unitsText, type ScheduleExpect } from "./schedule-check";

const SAUCE_ID = "0.0.1183558";
const SAUCE = longZero(SAUCE_ID)!;
const expectDefault: ScheduleExpect = { vault: VAULT, tokenOut: SAUCE_ID, amountInTinybar: toTinybar(5), minAmountOut: 9900n };

const fixture = (o: Omit<Parameters<typeof ownerSwapBody>[0], "token"> = {}) => ownerSwapBody({ token: SAUCE, ...o });
const encode = encodeScheduled;

describe("schedule check", () => {
  it("decodes an ownerSwap the worker schedules and finds it matches", () => {
    const d = decodeSchedule(fixture());
    expect(d).toMatchObject({ kind: "contractCall", contractEvm: VAULT.address, contractNum: null, fn: "ownerSwap", tokenOut: SAUCE, amountIn: 500_000_000n, minAmountOut: 9900n, payableTinybar: 0n, gas: 400_000 });
    expect(checkSchedule(d, expectDefault)).toEqual([]);
  });

  it("accepts the vault named by its contract number", () => {
    const d = decodeSchedule(fixture({ contract: ContractId.fromString(VAULT.contractId) }));
    expect(d.contractNum).toBe("0.0.7001");
    expect(checkSchedule(d, expectDefault)).toEqual([]);
  });

  it("refuses another contract", () => {
    expect(checkSchedule(decodeSchedule(fixture({ contract: ContractId.fromString("0.0.666") })), expectDefault)).toEqual(["It calls a contract that is not your vault."]);
  });

  it("refuses a different function", () => {
    expect(checkSchedule(decodeSchedule(fixture({ fn: "withdraw" })), expectDefault)).toContain("It is not an ownerSwap call.");
  });

  it("refuses attached HBAR", () => {
    expect(checkSchedule(decodeSchedule(fixture({ payable: 1 })), expectDefault)).toEqual(["It sends HBAR with the call."]);
  });

  it("refuses a different token, amount or minimum", () => {
    const other = longZero("0.0.42")!;
    expect(checkSchedule(decodeSchedule(fixture({ args: [other, 500_000_000n, 9900n] })), expectDefault)).toEqual(["It buys a different token."]);
    expect(checkSchedule(decodeSchedule(fixture({ args: [SAUCE, 600_000_000n, 9900n] })), expectDefault)).toEqual(["It spends a different amount."]);
    expect(checkSchedule(decodeSchedule(fixture({ args: [SAUCE, 500_000_000n, 1n] })), expectDefault)).toEqual(["It accepts a different minimum."]);
    expect(checkSchedule(decodeSchedule(fixture()), { ...expectDefault, minAmountOut: null })).toEqual(["It accepts a different minimum."]);
  });

  it("refuses a schedule that is not a contract call", () => {
    const transfer = new TransferTransaction().addHbarTransfer("0.0.5", Hbar.fromTinybars(-1)).addHbarTransfer("0.0.6", Hbar.fromTinybars(1));
    const d = decodeSchedule(encode(transfer));
    expect(d.kind).toBe("cryptoTransfer");
    expect(checkSchedule(d, expectDefault)).toHaveLength(1);
  });

  it("reads the mirror node and rejects a bad ID before asking", async () => {
    const body = fixture();
    const get = (async (url: string) => {
      expect(url).toBe("https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.99");
      return new Response(JSON.stringify({ transaction_body: body }));
    }) as unknown as typeof fetch;
    expect((await fetchSchedule("0.0.99", get)).transaction_body).toBe(body);
    await expect(fetchSchedule("../x", get)).rejects.toThrow("not valid");
  });

  it("writes token units with decimals", () => {
    expect(unitsText(123_450_000n, 8)).toBe("1.2345");
    expect(unitsText(5n, 6)).toBe("0.000005");
    expect(unitsText(700n, 0)).toBe("700");
    expect(longZero("0.0.15058")).toBe("0x0000000000000000000000000000000000003ad2");
  });
});
