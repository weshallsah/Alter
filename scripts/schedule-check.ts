// Evidence script for the approval path: can the AGENT schedule a call to
// ownerSwap() that only runs once the OWNER signs it? TESTNET only.
//
//   pnpm --filter @alter/scripts schedule-check [hbarAmount]
//
// 1. The agent creates a scheduled ContractExecute(ownerSwap) whose payer is the owner.
// 2. Nothing happens until the owner signs the schedule.
// 3. The owner signs; the network runs the call with the owner as msg.sender.
import {
  AccountId,
  ContractExecuteTransaction,
  ContractId,
  ScheduleCreateTransaction,
  ScheduleInfoQuery,
  ScheduleSignTransaction,
} from "@hashgraph/sdk";
import { encodeFunctionData, hexToBytes } from "viem";
import {
  getPool,
  hashscanTx,
  makeClient,
  mirrorGet,
  readWallet,
  requireEnv,
  walletAbi,
  type Address,
} from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";

loadRootEnv();
const wallet = requireEnv("SMART_WALLET_ADDRESS") as Address;
const ownerId = requireEnv("OWNER_ACCOUNT_ID");
const amountIn = BigInt(Math.round(Number(process.argv[2] ?? "3") * 1e8));
const pool = await getPool(requireEnv("SAUCE_TOKEN_ID"));

const agent = makeClient(requireEnv("AGENT_ACCOUNT_ID"), requireEnv("AGENT_KEY"));
const owner = makeClient(ownerId, requireEnv("OWNER_KEY"));
try {
  const before = await readWallet(wallet);
  console.log(`wallet before: ${Number(before.balance) / 1e8} HBAR, per-trade limit ${Number(before.perTradeLimit) / 1e8}`);

  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, wallet))
    .setGas(400_000)
    .setFunctionParameters(hexToBytes(encodeFunctionData({ abi: walletAbi, functionName: "ownerSwap", args: [pool.token.address, amountIn, 1n] })));
  const created = await new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setPayerAccountId(AccountId.fromString(ownerId))
    .setScheduleMemo(`alter schedule-check ${Date.now()}`)
    .execute(agent);
  const scheduleId = (await created.getReceipt(agent)).scheduleId!;
  console.log(`1. agent created schedule ${scheduleId.toString()}\n   ${hashscanTx(created.transactionId.toString())}`);

  const pending = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(agent);
  console.log(`2. before the owner signs: executed = ${pending.executed !== null}`);

  const signed = await new ScheduleSignTransaction().setScheduleId(scheduleId).execute(owner);
  const receipt = await signed.getReceipt(owner);
  console.log(`3. owner signed: ${receipt.status.toString()}\n   ${hashscanTx(signed.transactionId.toString())}`);

  await new Promise((r) => setTimeout(r, 6000));
  const info = await mirrorGet<{ executed_timestamp: string | null }>(`/api/v1/schedules/${scheduleId.toString()}`);
  const scheduledTxId = `${created.transactionId.toString()}?scheduled`;
  console.log(`   executed_timestamp: ${info.executed_timestamp}`);
  if (info.executed_timestamp) {
    const tx = await mirrorGet<{ transactions: { result: string; transaction_id: string }[] }>(
      `/api/v1/transactions?timestamp=${info.executed_timestamp}`,
    );
    console.log(`   scheduled call result: ${tx.transactions[0]?.result} (${tx.transactions[0]?.transaction_id})`);
  }
  const after = await readWallet(wallet);
  console.log(`wallet after: ${Number(after.balance) / 1e8} HBAR (scheduled tx ${scheduledTxId})`);
} finally {
  agent.close();
  owner.close();
}
