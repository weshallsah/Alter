import { walletAbi } from "@alter/chain/abi";
import { encodeFunctionData, parseEther, type AbiFunction } from "viem";
import type { Call } from "../types";

export interface EncodedCall {
  /** The vault (lowercase address) the call goes to. */
  contractId: `0x${string}`;
  gas: number;
  data: `0x${string}`;
  /** ETH sent with the call, in wei; null when the call sends none. */
  valueWei: bigint | null;
}

const fnAbi = (name: Call["fn"]) => {
  const item = (walletAbi as readonly { type: string; name?: string }[]).find((i) => i.type === "function" && i.name === name);
  if (!item) throw new Error(`AlterVault has no function ${name}`);
  return item as AbiFunction;
};

/** "1.5" ETH -> 1500000000000000000n wei, without floating point. */
export function ethToWei(eth: string): bigint {
  const t = eth.trim();
  if (!/^\d+(?:\.\d{1,18})?$/.test(t)) throw new Error(`"${eth}" is not an ETH amount`);
  return parseEther(t);
}

function toArg(type: string, value: string | boolean, fn: string): unknown {
  if (type === "bool") {
    if (typeof value !== "boolean") throw new Error(`${fn} expects true or false, got ${JSON.stringify(value)}`);
    return value;
  }
  if (typeof value !== "string") throw new Error(`${fn} expects a ${type}, got ${JSON.stringify(value)}`);
  if (type === "address") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error(`${fn} expects an address, got ${value}`);
    return value;
  }
  if (/^uint\d*$/.test(type)) {
    if (!/^\d+$/.test(value)) throw new Error(`${fn} expects a whole number, got ${value}`);
    return BigInt(value);
  }
  throw new Error(`${fn} has an argument of unsupported type ${type}`);
}

/** Turn an api Call into the calldata and value a vault transaction carries. */
export function encodeCall(call: Call): EncodedCall {
  const abi = fnAbi(call.fn);
  if (call.args.length !== abi.inputs.length) {
    throw new Error(`${call.fn} takes ${abi.inputs.length} arguments, got ${call.args.length}`);
  }
  const args = abi.inputs.map((input, i) => toArg(input.type, call.args[i], call.fn));
  if (!Number.isInteger(call.gas) || call.gas <= 0) throw new Error(`${call.fn} needs a positive gas limit`);

  let valueWei: bigint | null = null;
  if (call.payableEth !== undefined) {
    if (abi.stateMutability !== "payable") throw new Error(`${call.fn} cannot receive ETH`);
    valueWei = ethToWei(call.payableEth);
  }

  const data = encodeFunctionData({ abi: [abi], functionName: call.fn, args } as Parameters<typeof encodeFunctionData>[0]);
  return { contractId: call.contractId.toLowerCase() as `0x${string}`, gas: call.gas, data, valueWei };
}
