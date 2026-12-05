import { walletAbi } from "@alter/chain/abi";
import { encodeErrorResult, toFunctionSelector } from "viem";
import { describe, expect, it, vi } from "vitest";
import { plainWalletError, txIdOf } from "./errors";
import { failedTx, fetchRevertData, mirrorTxId, revertReason, VAULT_ERRORS } from "./revert";

type AbiError = Extract<(typeof walletAbi)[number], { type: "error" }>;
const errors = walletAbi.filter((x): x is AbiError => x.type === "error");

describe("vault revert reasons", () => {
  it("covers every custom error in AlterVault with the right selector", () => {
    expect(Object.keys(VAULT_ERRORS).sort()).toEqual(errors.map((e) => e.name).sort());
    for (const e of errors) expect(VAULT_ERRORS[e.name]!.selector).toBe(toFunctionSelector(`${e.name}(${e.inputs.map((i) => i.type).join(",")})`));
  });

  it("reads the reason from revert data or from a name in the text", () => {
    const data = encodeErrorResult({ abi: walletAbi, errorName: "OverDailyCap", args: [1n, 2n, 3n] });
    expect(revertReason(data)).toBe("The amount is over today's cap.");
    expect(revertReason(null, "execution reverted: NotOwner()")).toBe("Only the vault's owner can do this.");
    expect(revertReason("0xdeadbeef")).toBeNull();
  });

  it("keeps the old wording and adds the reason", () => {
    const status = { toString: () => "CONTRACT_REVERT_EXECUTED" };
    const err = failedTx(Object.assign(new Error("receipt for transaction 0.0.5@1.2 contained error status CONTRACT_REVERT_EXECUTED"), { status }), "0.0.5@1.2", VAULT_ERRORS.WalletPaused!.selector);
    expect(plainWalletError(err)).toBe("The vault refused the call. The vault is paused.");
    expect(plainWalletError(new Error("CONTRACT_REVERT_EXECUTED"))).toBe("The vault refused the call.");
    expect(txIdOf(err)).toBe("0.0.5@1.2");
  });

  it("asks the mirror node for the revert data with the mirror's ID form", async () => {
    expect(mirrorTxId("0.0.5@1700000000.000000001")).toBe("0.0.5-1700000000-000000001");
    const get = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error_message: "0x30cd7471" })));
    expect(await fetchRevertData("0.0.5@1.2", get as unknown as typeof fetch, 3, 0)).toBe("0x30cd7471");
    expect(get.mock.calls[0]![0]).toBe("https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0.0.5-1-2");
  });
});
