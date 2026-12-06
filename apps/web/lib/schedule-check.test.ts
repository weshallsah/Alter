import { ContractExecuteTransaction, ContractId, Hbar, TransferTransaction } from "@hiero-ledger/sdk";
import { encodeFunctionData, hexToBytes } from "viem";
import { walletAbi } from "@alter/chain/abi";
import { describe, expect, it } from "vitest";
import { encodeScheduled, ownerSwapBody, VAULT } from "@/test/schedule-fixture";
import { OWNER_SELL_MAX_GAS, OWNER_SWAP_MAX_GAS, checkSchedule, decodeSchedule, fetchSchedule, longZero, toTinybar, toUnits, unitsText, type ScheduleExpect } from "./schedule-check";

const SAUCE_ID = "0.0.1183558";
const SAUCE = longZero(SAUCE_ID)!;
const expectDefault: ScheduleExpect = { vault: VAULT, owner: "0.0.42", tokenOut: SAUCE_ID, amountIn: toTinybar(5), minAmountOut: 9900n };
const live = { payer_account_id: "0.0.42", deleted: false, executed_timestamp: null };

const fixture = (o: Omit<Parameters<typeof ownerSwapBody>[0], "token"> = {}) => ownerSwapBody({ token: SAUCE, ...o });
const encode = encodeScheduled;

describe("schedule check", () => {
  it("decodes an ownerSwap the worker schedules and finds it matches", () => {
    const d = decodeSchedule(fixture());
    expect(d).toMatchObject({ kind: "contractCall", contractEvm: VAULT.address, contractNum: null, fn: "ownerSwap", tokenOut: SAUCE, amountIn: 500_000_000n, minAmountOut: 9900n, payableTinybar: 0n, gas: 400_000 });
    expect(checkSchedule(d, expectDefault, live)).toEqual([]);
  });

  it("accepts the vault named by its contract number", () => {
    const d = decodeSchedule(fixture({ contract: ContractId.fromString(VAULT.contractId) }));
    expect(d.contractNum).toBe("0.0.7001");
    expect(checkSchedule(d, expectDefault, live)).toEqual([]);
  });

  it("refuses another contract", () => {
    expect(checkSchedule(decodeSchedule(fixture({ contract: ContractId.fromString("0.0.666") })), expectDefault, live)).toEqual(["It calls a contract that is not your vault."]);
  });

  it("refuses a different function", () => {
    expect(checkSchedule(decodeSchedule(fixture({ fn: "withdraw" })), expectDefault, live)).toContain("It is not an ownerSwap call.");
  });

  it("refuses attached HBAR", () => {
    expect(checkSchedule(decodeSchedule(fixture({ payable: 1 })), expectDefault, live)).toEqual(["It sends HBAR with the call."]);
  });

  it("refuses a different token, amount or minimum", () => {
    const other = longZero("0.0.42")!;
    expect(checkSchedule(decodeSchedule(fixture({ args: [other, 500_000_000n, 9900n] })), expectDefault, live)).toEqual(["It buys a different token."]);
    expect(checkSchedule(decodeSchedule(fixture({ args: [SAUCE, 600_000_000n, 9900n] })), expectDefault, live)).toEqual(["It spends a different amount."]);
    expect(checkSchedule(decodeSchedule(fixture({ args: [SAUCE, 500_000_000n, 1n] })), expectDefault, live)).toEqual(["It accepts a different minimum."]);
    expect(checkSchedule(decodeSchedule(fixture()), { ...expectDefault, minAmountOut: null }, live)).toEqual(["It accepts a different minimum."]);
  });

  it("checks an ownerSell ask: the token, the units sold and the least HBAR back", () => {
    const sell: ScheduleExpect = { ...expectDefault, side: "sell", amountIn: toUnits(5, 8), minAmountOut: 9900n };
    const d = decodeSchedule(fixture({ fn: "ownerSell" }));
    expect(d).toMatchObject({ fn: "ownerSell", tokenOut: SAUCE, amountIn: 500_000_000n, minAmountOut: 9900n });
    expect(checkSchedule(d, sell, live)).toEqual([]);
    // A buy schedule never passes for a sell ask, nor a sell schedule for a buy ask.
    expect(checkSchedule(decodeSchedule(fixture()), sell, live)).toEqual(["It is not an ownerSell call."]);
    expect(checkSchedule(d, expectDefault, live)).toEqual(["It is not an ownerSwap call."]);
    expect(checkSchedule(decodeSchedule(fixture({ fn: "ownerSell", args: [SAUCE, 600_000_000n, 9900n] })), sell, live)).toEqual(["It sells a different amount."]);
    expect(checkSchedule(decodeSchedule(fixture({ fn: "ownerSell", args: [longZero("0.0.42")!, 500_000_000n, 9900n] })), sell, live)).toEqual(["It sells a different token."]);
    // Units that could not be worked out (decimals unread) never pass.
    expect(checkSchedule(d, { ...sell, amountIn: null }, live)).toEqual(["It sells a different amount."]);
  });

  it("refuses a schedule that is not a contract call", () => {
    const transfer = new TransferTransaction().addHbarTransfer("0.0.5", Hbar.fromTinybars(-1)).addHbarTransfer("0.0.6", Hbar.fromTinybars(1));
    const d = decodeSchedule(encode(transfer));
    expect(d.kind).toBe("cryptoTransfer");
    expect(checkSchedule(d, expectDefault, live)).toHaveLength(1);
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

  it("refuses a deleted, executed or someone else's schedule", () => {
    const d = decodeSchedule(fixture());
    expect(checkSchedule(d, expectDefault, { ...live, deleted: true })).toEqual(["It was deleted on Hedera."]);
    expect(checkSchedule(d, expectDefault, { ...live, executed_timestamp: "1700000000.000000001" })).toEqual(["Hedera already ran it."]);
    expect(checkSchedule(d, expectDefault, { ...live, payer_account_id: "0.0.666" })).toEqual(["It charges 0.0.666, not your account 0.0.42."]);
    expect(checkSchedule(d, expectDefault, {})).toEqual(["Hedera doesn't say who pays for it."]);
  });

  it("refuses too much gas or too high a fee", () => {
    const body = (gas: number, feeHbar?: number) => {
      const tx = new ContractExecuteTransaction()
        .setContractId(ContractId.fromEvmAddress(0, 0, VAULT.address))
        .setGas(gas)
        .setFunctionParameters(hexToBytes(encodeFunctionData({ abi: walletAbi, functionName: "ownerSwap", args: [SAUCE as `0x${string}`, 500_000_000n, 9900n] })));
      if (feeHbar !== undefined) tx.setMaxTransactionFee(new Hbar(feeHbar));
      return decodeSchedule(encode(tx));
    };
    expect(checkSchedule(body(OWNER_SWAP_MAX_GAS), expectDefault, live)).toEqual([]);
    expect(checkSchedule(body(OWNER_SWAP_MAX_GAS + 1), expectDefault, live)).toEqual(["It asks for 500,001 gas, above the 500,000 Alter allows."]);
    // A sell needs about 1.7M gas, so its cap is higher; a buy may not borrow it.
    expect(OWNER_SELL_MAX_GAS).toBe(2_000_000);
    expect(body(400_000, 5).maxFeeTinybar).toBe(500_000_000n);
    expect(checkSchedule(body(400_000, 5), expectDefault, live)).toEqual([]);
    expect(checkSchedule(body(400_000, 50), expectDefault, live)).toEqual(["It lets Hedera charge you up to 50 HBAR in fees, above the 5 HBAR Alter allows."]);
  });
});
