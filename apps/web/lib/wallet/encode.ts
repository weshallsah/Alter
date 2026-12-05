import { walletAbi } from "@alter/chain/abi";
import { encodeFunctionData, hexToBytes, type AbiFunction } from "viem";
import type { Call } from "../types";

export interface EncodedCall {
  contractId: string;
  gas: number;
  data: Uint8Array;
  /** HBAR sent with the call, in tinybars; null when the call sends none. */
  payableTinybar: bigint | null;
}

const fnAbi = (name: Call["fn"]) => {
  const item = (walletAbi as readonly { type: string; name?: string }[]).find((i) => i.type === "function" && i.name === name);
  if (!item) throw new Error(`AlterVault has no function ${name}`);
  return item as AbiFunction;
};

/** "1.5" HBAR -> 150000000n tinybars, without floating point. */
export function hbarToTinybar(hbar: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(hbar.trim());
  if (!m) throw new Error(`"${hbar}" is not an HBAR amount`);
  return BigInt(m[1]) * 100_000_000n + BigInt((m[2] ?? "").padEnd(8, "0"));
}

function toArg(type: string, value: string | boolean, fn: string): unknown {
  if (type === "bool") {
    if (typeof value !== "boolean") throw new Error(`${fn} expects true or false, got ${JSON.stringify(value)}`);
    return value;
  }
  if (typeof value !== "string") throw new Error(`${fn} expects a ${type}, got ${JSON.stringify(value)}`);
  if (type === "address") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error(`${fn} expects an EVM address, got ${value}`);
    return value;
  }
  if (/^uint\d*$/.test(type)) {
    if (!/^\d+$/.test(value)) throw new Error(`${fn} expects a whole number, got ${value}`);
    return BigInt(value);
  }
  throw new Error(`${fn} has an argument of unsupported type ${type}`);
}

/** Turn an api Call into the bytes a ContractExecuteTransaction carries. */
export function encodeCall(call: Call): EncodedCall {
  const abi = fnAbi(call.fn);
  if (call.args.length !== abi.inputs.length) {
    throw new Error(`${call.fn} takes ${abi.inputs.length} arguments, got ${call.args.length}`);
  }
  const args = abi.inputs.map((input, i) => toArg(input.type, call.args[i], call.fn));
  if (!Number.isInteger(call.gas) || call.gas <= 0) throw new Error(`${call.fn} needs a positive gas limit`);

  let payableTinybar: bigint | null = null;
  if (call.payableHbar !== undefined) {
    if (abi.stateMutability !== "payable") throw new Error(`${call.fn} cannot receive HBAR`);
    payableTinybar = hbarToTinybar(call.payableHbar);
  }

  const data = encodeFunctionData({ abi: [abi], functionName: call.fn, args } as Parameters<typeof encodeFunctionData>[0]);
  return { contractId: call.contractId, gas: call.gas, data: hexToBytes(data), payableTinybar };
}
