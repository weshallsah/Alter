import {
  AccountId,
  ContractExecuteTransaction,
  ContractId,
  ScheduleCreateTransaction,
  ScheduleDeleteTransaction,
  ScheduleSignTransaction,
  type Client,
} from "@hashgraph/sdk";
import { OWNER_SELL_MAX_GAS, SCHEDULE_LIFE_MS } from "@alter/core";
import { encodeFunctionData, hexToBytes } from "viem";
import { walletAbi } from "./abi.js";
import { MirrorError, mirrorGet, type Address } from "./mirror.js";

export interface OwnerSwapSchedule {
  wallet: Address;
  /** The owner's account: payer of the scheduled call, so its signature is required and it is msg.sender. */
  ownerId: string;
  /** "sell" schedules ownerSell(); left out, ownerSwap() (a buy). */
  side?: "sell";
  /** The token bought, or sold. */
  tokenOut: Address;
  /** Buy: tinybars to spend. Sell: the token amount to sell, in its smallest unit. */
  amountInTinybar: bigint;
  /** Buy: least tokens back. Sell: least tinybars back. */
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
    .setGas(s.side === "sell" ? OWNER_SELL_MAX_GAS : 400_000)
    .setFunctionParameters(
      hexToBytes(
        encodeFunctionData({
          abi: walletAbi,
          functionName: s.side === "sell" ? "ownerSell" : "ownerSwap",
          args: [s.tokenOut, s.amountInTinybar, s.minAmountOut],
        }),
      ),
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
  /** Set when the schedule can never run: it was deleted, or it expired unsigned. */
  gone: "deleted" | "expired" | null;
}

/** What the mirror node says about a schedule. */
export interface ScheduleInfo {
  executed_timestamp: string | null;
  deleted?: boolean;
  /** Set only for schedules created with an explicit expiry; otherwise null. */
  expiration_time?: string | null;
  /** When the schedule was created, "seconds.nanos". */
  consensus_timestamp?: string | null;
}

const DEFAULT_SCHEDULE_LIFE_S = SCHEDULE_LIFE_MS / 1000;
/** Slack before an unsigned schedule is called expired, so a last-second signature is not missed. */
const EXPIRY_MARGIN_S = 60;

/** Whether an unexecuted schedule can never run: deleted, or past its expiry. Pure. */
export function scheduleGone(info: ScheduleInfo, nowMs: number): "deleted" | "expired" | null {
  if (info.executed_timestamp) return null;
  if (info.deleted) return "deleted";
  const expiry = info.expiration_time
    ? Number(info.expiration_time)
    : info.consensus_timestamp
      ? Number(info.consensus_timestamp) + DEFAULT_SCHEDULE_LIFE_S
      : null;
  return expiry !== null && nowMs / 1000 > expiry + EXPIRY_MARGIN_S ? "expired" : null;
}

/** Whether a schedule has executed, and how the scheduled call ended. Read from the mirror node. */
export async function getScheduleExecution(scheduleId: string): Promise<ScheduleExecution> {
  const info = await mirrorGet<ScheduleInfo>(`/api/v1/schedules/${scheduleId}`);
  if (!info.executed_timestamp) return { executedAt: null, result: null, gone: scheduleGone(info, Date.now()) };
  const tx = await mirrorGet<{ transactions: { result: string }[] }>(`/api/v1/transactions?timestamp=${info.executed_timestamp}`);
  return { executedAt: info.executed_timestamp, result: tx.transactions[0]?.result ?? null, gone: null };
}

/** A transaction as the mirror node lists it under /api/v1/transactions/{id}. */
export interface MirrorTransaction {
  name: string;
  result: string;
  entity_id: string | null;
  transaction_id: string;
  scheduled: boolean;
}

/** Why a transaction is not the owner's successful ScheduleSign of a schedule; null when it is. */
export type ScheduleSignProblem = "bad_id" | "not_found" | "not_schedule_sign" | "wrong_schedule" | "wrong_payer" | "failed";

/** "0.0.5@1700000000.000000001" as the mirror node spells it, "0.0.5-1700000000-000000001"; null when it is not a transaction ID. */
export function mirrorTransactionId(txId: string): string | null {
  const m = /^(0\.0\.\d+)[@-](\d+)[.-](\d+)$/.exec(txId.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Checks the mirror node's transactions for `txId`: a successful, non-scheduled SCHEDULESIGN of `scheduleId`, paid by `ownerId`. Pure. */
export function scheduleSignProblem(txs: MirrorTransaction[], txId: string, scheduleId: string, ownerId: string): ScheduleSignProblem | null {
  const id = mirrorTransactionId(txId);
  if (!id) return "bad_id";
  const sign = txs.find((t) => t.transaction_id === id && !t.scheduled && t.name === "SCHEDULESIGN");
  if (!sign) return txs.length ? "not_schedule_sign" : "not_found";
  if (sign.entity_id !== scheduleId) return "wrong_schedule";
  // The payer is the account in the transaction ID, and a payer always signs its own transaction.
  if (id.split("-")[0] !== ownerId) return "wrong_payer";
  return sign.result === "SUCCESS" ? null : "failed";
}

/** Reads `txId` from the mirror node and checks it is the owner's successful ScheduleSign of `scheduleId`. */
export async function verifyScheduleSign(txId: string, scheduleId: string, ownerId: string): Promise<ScheduleSignProblem | null> {
  const id = mirrorTransactionId(txId);
  if (!id) return "bad_id";
  let txs: MirrorTransaction[];
  try {
    txs = (await mirrorGet<{ transactions: MirrorTransaction[] }>(`/api/v1/transactions/${id}`)).transactions;
  } catch (err) {
    if (err instanceof MirrorError && err.status === 404) return "not_found";
    throw err;
  }
  return scheduleSignProblem(txs, txId, scheduleId, ownerId);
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
      if (execution.executedAt && execution.result) return { ...execution, signTxId };
    } catch {
      // mirror node not caught up yet
    }
  }
  return { executedAt: null, result: null, gone: null, signTxId };
}

/** Withdraw a proposal the owner rejected. Needs the admin key set at creation (the agent's). */
export async function deleteSchedule(agent: Client, scheduleId: string): Promise<void> {
  const response = await new ScheduleDeleteTransaction().setScheduleId(scheduleId).execute(agent);
  await response.getReceipt(agent);
}
