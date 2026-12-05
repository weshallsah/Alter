import {
  Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  ScheduleId,
  ScheduleSignTransaction,
  TransactionId,
  type Transaction,
} from "@hiero-ledger/sdk";
import type { Call } from "../types";
import { encodeCall } from "./encode";

export function contractExecuteTx(call: Call): ContractExecuteTransaction {
  const enc = encodeCall(call);
  const tx = new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(enc.contractId))
    .setGas(enc.gas)
    .setFunctionParameters(enc.data);
  if (enc.payableTinybar !== null) tx.setPayableAmount(Hbar.fromTinybars(enc.payableTinybar.toString()));
  return tx;
}

export function scheduleSignTx(scheduleId: string): ScheduleSignTransaction {
  return new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId));
}

let testnet: Client | null = null;

/** Payer and node list, then frozen: what the wallet (or the dev signer) signs. */
export function freezeForPayer<T extends Transaction>(tx: T, accountId: string): T {
  testnet ??= Client.forTestnet();
  tx.setTransactionId(TransactionId.generate(accountId));
  return tx.freezeWith(testnet);
}

export const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
