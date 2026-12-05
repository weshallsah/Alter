// Send test HBAR from the owner account to another account from .env, on TESTNET.
//
//   pnpm --filter @alter/scripts fund MARKET_MOVER 600
//   pnpm --filter @alter/scripts fund AGENT 20
import { Hbar, TransferTransaction } from "@hashgraph/sdk";
import { getAccount, hashscanTx, makeClient, requireEnv } from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";
import { fail } from "./env-file.js";

loadRootEnv();
const [prefix, hbarArg] = process.argv.slice(2);
const hbar = Number(hbarArg);
if (!prefix || !/^[A-Z_]+$/.test(prefix) || !Number.isFinite(hbar) || hbar <= 0) {
  fail("fund", "usage: fund <PREFIX> <hbar>   e.g. fund MARKET_MOVER 600");
}
const ownerId = requireEnv("OWNER_ACCOUNT_ID");
const toId = requireEnv(`${prefix}_ACCOUNT_ID`);

const client = makeClient(ownerId, requireEnv("OWNER_KEY"));
try {
  const response = await new TransferTransaction()
    .addHbarTransfer(ownerId, new Hbar(-hbar))
    .addHbarTransfer(toId, new Hbar(hbar))
    .execute(client);
  const receipt = await response.getReceipt(client);
  console.log(`sent ${hbar} HBAR to ${prefix} ${toId}: ${receipt.status.toString()}\n  ${hashscanTx(response.transactionId.toString())}`);
  await new Promise((r) => setTimeout(r, 4000));
  for (const id of [ownerId, toId]) console.log(`  ${id}: ${(await getAccount(id)).balance.balance / 1e8} HBAR`);
} finally {
  client.close();
}
