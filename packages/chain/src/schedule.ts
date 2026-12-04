import {
  AccountId,
  ContractExecuteTransaction,
  ContractId,
  ScheduleCreateTransaction,
  ScheduleDeleteTransaction,
  ScheduleSignTransaction,
  type Client,
} from "@hashgraph/sdk";
import { encodeFunctionData, hexToBytes } from "viem";
import { walletAbi } from "./abi.js";
import { mirrorGet, type Address } from "./mirror.js";

export interface OwnerSwapSchedule {
  wallet: Address;
  /** The owner's account: payer of the scheduled call, so its signature is required and it is msg.sender. */
  ownerId: string;
  tokenOut: Address;
  amountInTinybar: bigint;
  minAmountOut: bigint;
  /** Makes the schedule unique; identical schedules are rejected by the network. */
  memo: string;
}

/**
 * The agent proposes an above-limit trade as a Hedera scheduled transaction:
 * a call to ownerSwap() that the network runs only once the owner has signed.
 * The agent keeps the admin key so it can withdraw the proposal if the owner says no.
 * Verified on testnet with scripts/schedule-check.ts.
 */
export async function createOwnerSwapSchedule(agent: Client, s: OwnerSwapSchedule): Promise<{ scheduleId: string; txId: string }> {
  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, s.wallet))
    .setGas(400_000)
    .setFunctionParameters(
      hexToBytes(encodeFunctionData({ abi: walletAbi, functionName: "ownerSwap", args: [s.tokenOut, s.amountInTinybar, s.minAmountOut] })),
    );
  const tx = new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setPayerAccountId(AccountId.fromString(s.ownerId))
    .setScheduleMemo(s.memo);
  if (agent.operatorPublicKey) tx.setAdminKey(agent.operatorPublicKey);
  const response = await tx.execute(agent);
  const receipt = await response.getReceipt(agent);
  return { scheduleId: receipt.scheduleId!.toString(), txId: response.transactionId.toString() };
}

export interface ScheduleExecution {
  /** Consensus timestamp of the scheduled call, e.g. "1796415314.886160547". Null if it has not run. */
  executedAt: string | null;
  /** Result of the scheduled call, e.g. SUCCESS or CONTRACT_REVERT_EXECUTED. */
  result: string | null;
}

/** Whether a schedule has executed, and how the scheduled call ended. Read from the mirror node. */
export async function getScheduleExecution(scheduleId: string): Promise<ScheduleExecution> {
  const info = await mirrorGet<{ executed_timestamp: string | null }>(`/api/v1/schedules/${scheduleId}`);
  if (!info.executed_timestamp) return { executedAt: null, result: null };
  const tx = await mirrorGet<{ transactions: { result: string }[] }>(`/api/v1/transactions?timestamp=${info.executed_timestamp}`);
  return { executedAt: info.executed_timestamp, result: tx.transactions[0]?.result ?? null };
}

/** The owner signs the schedule; the network then runs the call. Waits for the mirror node to show the result. */
export async function signSchedule(owner: Client, scheduleId: string): Promise<ScheduleExecution & { signTxId: string }> {
  const response = await new ScheduleSignTransaction().setScheduleId(scheduleId).execute(owner);
  await response.getReceipt(owner);
  const signTxId = response.transactionId.toString();
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const execution = await getScheduleExecution(scheduleId);
      if (execution.executedAt) return { ...execution, signTxId };
    } catch {
      // mirror node not caught up yet
    }
  }
  return { executedAt: null, result: null, signTxId };
}

/** Withdraw a proposal the owner rejected. Needs the admin key set at creation (the agent's). */
export async function deleteSchedule(agent: Client, scheduleId: string): Promise<void> {
  const response = await new ScheduleDeleteTransaction().setScheduleId(scheduleId).execute(agent);
  await response.getReceipt(agent);
}
