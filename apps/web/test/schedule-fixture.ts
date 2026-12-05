import { walletAbi } from "@alter/chain/abi";
import { proto } from "@hiero-ledger/proto";
import { ContractExecuteTransaction, ContractId, Hbar } from "@hiero-ledger/sdk";
import { encodeFunctionData, hexToBytes } from "viem";

export const VAULT = { contractId: "0.0.7001", address: "0x1234567890abcdef1234567890abcdef12345678" };

type Scheduled = { _getScheduledTransactionBody(): proto.ISchedulableTransactionBody };

/** The base64 body the mirror node serves for a schedule, built with the SDK like packages/chain schedule.ts. */
export function encodeScheduled(tx: unknown): string {
  const bytes = proto.SchedulableTransactionBody.encode((tx as Scheduled)._getScheduledTransactionBody()).finish();
  return btoa(String.fromCharCode(...bytes));
}

export function ownerSwapBody(o: { contract?: ContractId; fn?: "ownerSwap" | "ownerSell" | "withdraw"; args?: readonly unknown[]; payable?: number; token: string }): string {
  const data =
    o.fn === "withdraw"
      ? encodeFunctionData({ abi: walletAbi, functionName: "withdraw", args: [500_000_000n] })
      : encodeFunctionData({ abi: walletAbi, functionName: o.fn === "ownerSell" ? "ownerSell" : "ownerSwap", args: (o.args ?? [o.token, 500_000_000n, 9900n]) as [`0x${string}`, bigint, bigint] });
  const tx = new ContractExecuteTransaction()
    .setContractId(o.contract ?? ContractId.fromEvmAddress(0, 0, VAULT.address))
    .setGas(400_000)
    .setFunctionParameters(hexToBytes(data));
  if (o.payable) tx.setPayableAmount(Hbar.fromTinybars(o.payable));
  return encodeScheduled(tx);
}
