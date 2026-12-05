// Seed the local database for a demo or a command-line run, without the API:
// one Charter (SAUCE allowed, 2 HBAR per trade, 10 HBAR a day, 1% slippage)
// and one armed card for OWNER_ACCOUNT_ID, plus its vaults row when
// SMART_WALLET_ADDRESS is set. It sends nothing to Hedera (it reads the mirror
// node for the vault row) and does not push limits to the wallet.
//
//   pnpm --filter @alter/scripts demo-seed [risePercent] [windowMin] [sizeHbar]
//
// Defaults: fires when SAUCE rises 0.5% within 5 minutes, buys with 1 HBAR.
// Everything this script writes is synthetic demo configuration, not trading history.
import { createHash } from "node:crypto";
import { charterHashInput, renderCard, type CharterInput } from "@alter/core";
import { createDb, requireDatabaseUrl, schema, seedLegacyVault } from "@alter/db";
import { loadRootEnv } from "@alter/chain/node-env";
import { desc, eq } from "drizzle-orm";

loadRootEnv();
const [pctArg = "0.5", windowArg = "5", sizeArg = "1"] = process.argv.slice(2);
const sauce = process.env.SAUCE_TOKEN_ID ?? "0.0.1183558";
const ownerAccountId = process.env.OWNER_ACCOUNT_ID;
if (!ownerAccountId) {
  console.error("demo-seed: set OWNER_ACCOUNT_ID (the vault owner the charter and card belong to)");
  process.exit(1);
}

const charter: CharterInput = {
  allowedTokens: [sauce],
  bannedTokens: [],
  maxTradeAmount: 2,
  dailyCapAmount: 10,
  maxSlippageBps: 100,
  statement: "Trade small amounts of SAUCE with my HBAR. Never anything else, never more than 2 HBAR at once without asking me.",
};

const handle = createDb(requireDatabaseUrl());
try {
  const vault = process.env.SMART_WALLET_ADDRESS;
  if (vault) {
    const mirrorUrl = process.env.HEDERA_MIRROR_NODE_URL || "https://testnet.mirrornode.hedera.com";
    const added = await seedLegacyVault(handle.db, { ownerAccountId, vault, mirrorUrl });
    console.log(added ? `vault row added for ${ownerAccountId}` : `vault row for ${ownerAccountId} already present`);
  } else {
    console.log("SMART_WALLET_ADDRESS not set: no vault row written; the worker skips this owner until it has one");
  }

  const hash = createHash("sha256").update(charterHashInput(charter)).digest("hex");
  const [latest] = await handle.db
    .select()
    .from(schema.charters)
    .where(eq(schema.charters.ownerAccountId, ownerAccountId))
    .orderBy(desc(schema.charters.version))
    .limit(1);
  if (latest?.hash === hash) {
    console.log(`charter v${latest.version} already current`);
  } else {
    const version = (latest?.version ?? 0) + 1;
    await handle.db.insert(schema.charters).values({ ...charter, ownerAccountId, hash, version });
    console.log(`saved charter v${version} (${hash.slice(0, 12)}...)`);
  }

  const card = {
    sourceText: `(demo seed) when SAUCE rises ${pctArg}% within ${windowArg} minutes, buy ${sizeArg} HBAR of it`,
    conditions: { priceChangePct: Number(pctArg), windowMin: Number(windowArg), minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
    action: { tokenOut: sauce, sizeAmount: Number(sizeArg) },
  };
  const [row] = await handle.db.insert(schema.cards).values({ ...card, ownerAccountId, status: "armed" }).returning();
  console.log(`armed card ${row!.id}: ${renderCard(card, "SAUCE")}`);
} finally {
  await handle.close();
}
