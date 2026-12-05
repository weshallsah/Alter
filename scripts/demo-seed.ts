// Seed the local database for a demo or a command-line run, without the API:
// one Charter (SAUCE allowed, 2 HBAR per trade, 10 HBAR a day, 1% slippage)
// and one armed card. Database only: it sends nothing to Hedera, and it does
// not push limits to the wallet (deploy-wallet set the same limits).
//
//   pnpm --filter @alter/scripts demo-seed [risePercent] [windowMin] [sizeHbar]
//
// Defaults: fires when SAUCE rises 0.5% within 5 minutes, buys with 1 HBAR.
// Everything this script writes is synthetic demo configuration, not trading history.
import { createHash } from "node:crypto";
import { charterHashInput, renderCard, type CharterInput } from "@alter/core";
import { demoMode, demoModeOffMessage } from "@alter/chain";
import { createDb, loadRootEnv, requireDatabaseUrl, schema } from "@alter/db";
import { desc } from "drizzle-orm";

loadRootEnv();
if (!demoMode()) {
  console.error(`demo-seed: ${demoModeOffMessage("Seeding the demo Charter and card")}`);
  process.exit(1);
}
const [pctArg = "0.5", windowArg = "5", sizeArg = "1"] = process.argv.slice(2);
const sauce = process.env.SAUCE_TOKEN_ID ?? "0.0.1183558";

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
  const hash = createHash("sha256").update(charterHashInput(charter)).digest("hex");
  const [latest] = await handle.db.select().from(schema.charters).orderBy(desc(schema.charters.version)).limit(1);
  if (latest?.hash === hash) {
    console.log(`charter v${latest.version} already current`);
  } else {
    const version = (latest?.version ?? 0) + 1;
    await handle.db.insert(schema.charters).values({ ...charter, hash, version });
    console.log(`saved charter v${version} (${hash.slice(0, 12)}...)`);
  }

  const card = {
    sourceText: `(demo seed) when SAUCE rises ${pctArg}% within ${windowArg} minutes, buy ${sizeArg} HBAR of it`,
    conditions: { priceChangePct: Number(pctArg), windowMin: Number(windowArg), minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
    action: { tokenOut: sauce, sizeAmount: Number(sizeArg) },
  };
  const [row] = await handle.db.insert(schema.cards).values({ ...card, status: "armed" }).returning();
  console.log(`armed card ${row!.id}: ${renderCard(card, "SAUCE")}`);
} finally {
  await handle.close();
}
