import { encodeFunctionData, parseAbi } from "viem";
import type { SendableTx } from "./backend";
import { checkCall } from "./check-call";
import { encodeCall } from "./encode";

const erc20Transfer = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);

/** Refuses anything but a valid owner call on `vaultIds` before it becomes a transaction. */
export function contractCallTx(input: unknown, vaultIds: Parameters<typeof checkCall>[1]): SendableTx {
  const call = checkCall(input, vaultIds);
  if (call.fn === "depositToken") throw new Error("A token deposit is an ERC-20 transfer, not a vault call.");
  const enc = encodeCall(call);
  return { to: enc.contractId, data: enc.data, value: enc.valueWei ?? 0n, gas: BigInt(enc.gas) };
}

/**
 * The transaction for an owner call. A `depositToken` becomes an ERC-20 `transfer` of the token into the vault the
 * call names (one of `vaultIds`, checked first), so tokens only ever go into the owner's own vault.
 */
export function callTx(input: unknown, vaultIds: Parameters<typeof checkCall>[1]): SendableTx {
  const call = checkCall(input, vaultIds);
  if (call.fn !== "depositToken") return contractCallTx(call, vaultIds);
  const [token, units] = call.args;
  if (typeof token !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(token) || typeof units !== "string" || !/^[1-9]\d*$/.test(units)) {
    throw new Error("Alter sent a token deposit it can't show you plainly, so nothing was signed.");
  }
  const data = encodeFunctionData({ abi: erc20Transfer, functionName: "transfer", args: [call.contractId as `0x${string}`, BigInt(units)] });
  return { to: token.toLowerCase() as `0x${string}`, data, value: 0n, gas: BigInt(call.gas) };
}
