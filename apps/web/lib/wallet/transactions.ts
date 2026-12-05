import {
  Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  ScheduleId,
  ScheduleSignTransaction,
  TokenId,
  TransactionId,
  TransferTransaction,
  type Transaction,
} from "@hiero-ledger/sdk";
import { checkCall } from "./check-call";
import { encodeCall } from "./encode";

/** Refuses anything but a valid owner call on `vaultId` before it becomes a transaction. */
export function contractExecuteTx(input: unknown, vaultId: Parameters<typeof checkCall>[1]): ContractExecuteTransaction {
  const call = checkCall(input, vaultId);
  if (call.fn === "depositToken") throw new Error("A token deposit is a transfer, not a contract call.");
  const enc = encodeCall(call);
  const tx = new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(enc.contractId))
    .setGas(enc.gas)
    .setFunctionParameters(enc.data);
  if (enc.payableTinybar !== null) tx.setPayableAmount(Hbar.fromTinybars(enc.payableTinybar.toString()));
  return tx;
}

/** "0x" + 40 hex digits in Hedera's long-zero form -> "0.0.N"; null for any other address. */
export function tokenIdOf(address: string): string | null {
  const m = /^0x([0-9a-fA-F]{8})([0-9a-fA-F]{16})([0-9a-fA-F]{16})$/.exec(address);
  return m ? `${BigInt(`0x${m[1]}`)}.${BigInt(`0x${m[2]}`)}.${BigInt(`0x${m[3]}`)}` : null;
}

/**
 * The transaction for an owner call. A `depositToken` becomes a transfer of the token from `payer` into the vault
 * the call names (one of `vaultIds`, checked first), so tokens only ever go into the owner's own vault.
 */
export function callTx(input: unknown, vaultIds: Parameters<typeof checkCall>[1], payer: string): Transaction {
  const call = checkCall(input, vaultIds);
  if (call.fn !== "depositToken") return contractExecuteTx(call, vaultIds);
  const [address, units] = call.args;
  const tokenId = typeof address === "string" ? tokenIdOf(address) : null;
  if (!tokenId || typeof units !== "string" || !/^[1-9]\d*$/.test(units)) throw new Error("Alter sent a token deposit it can't show you plainly, so nothing was signed.");
  const amount = BigInt(units);
  const token = TokenId.fromString(tokenId);
  return new TransferTransaction().addTokenTransfer(token, payer, -amount).addTokenTransfer(token, call.contractId, amount);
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
