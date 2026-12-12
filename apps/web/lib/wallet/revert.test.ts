import { walletAbi } from "@alter/chain/abi";
import { BaseError, encodeErrorResult, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import { plainWalletError, txIdOf } from "./errors";
import { failedTx, revertDataOf, revertReason, VAULT_ERRORS } from "./revert";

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

  it("keeps the vault-refused wording and adds the reason", () => {
    const hash = "0xabc123";
    const err = failedTx(new Error("The transaction reverted on Base Sepolia."), hash, VAULT_ERRORS.WalletPaused!.selector);
    expect(plainWalletError(err)).toBe("The vault refused the call. The vault is paused.");
    expect(plainWalletError(failedTx(new Error("reverted"), hash))).toBe("The vault refused the call.");
    expect(plainWalletError(new Error("execution reverted"))).toBe("The vault refused the call.");
    expect(txIdOf(err)).toBe(hash);
  });

  it("finds revert data buried in a viem error", () => {
    const inner = Object.assign(new BaseError("inner"), { data: "0x30cd7471" });
    const outer = new BaseError("outer", { cause: inner });
    expect(revertDataOf(outer)).toBe("0x30cd7471");
    expect(revertDataOf(new Error("plain"))).toBeNull();
  });

  it("says plainly what the wallet or the network answered", () => {
    expect(plainWalletError(new Error("User rejected the request."))).toBe("You declined in your wallet.");
    expect(plainWalletError(new Error("insufficient funds for gas * price + value"))).toBe("Your account does not have enough ETH to pay the fee.");
  });
});
