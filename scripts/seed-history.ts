// SEEDED DEMO DATA. Gives the OWNER account a short, real trade history on
// TESTNET that shows one clear habit: buying SAUCE right after its price drops.
//
//   pnpm --filter @alter/scripts seed-history [rounds] [sizeHbar] [--force]
//
// Defaults: 16 rounds, 1 HBAR per buy, plus 4 buys that follow no drop.
// Each round:
//   1. MARKET_MOVER sells SAUCE so the pool price drops about 0.5% (the staged dip)
//   2. OWNER buys SAUCE with HBAR on SaucerSwap, from the owner's own account
//   3. MARKET_MOVER buys back, returning the price to where it started
//   4. a wait longer than one minute, so the next dip stands alone
//
// Every swap is a real testnet transaction. The owner's swaps carry the memo
// SEED_MEMO, so anyone (and the history reader) can tell them from real trading.
// Nothing here goes through the wallet contract or the agent.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AccountAllowanceApproveTransaction, TokenAssociateTransaction, type Client } from "@hashgraph/sdk";
import type { Abi } from "viem";
import {
  getAccount,
  getPool,
  demoMode,
  demoModeOffMessage,
  getTokenBalance,
  hashscanTx,
  hbarInForPriceRise,
  loadRootEnv,
  makeClient,
  minOutForSlippage,
  quoteHbarToToken,
  requireEnv,
  routerAbi,
  routerAddress,
  SEED_MEMO,
  sendContractTx,
  tokenInForPriceDrop,
  whbarAddress,
  type Address,
  type PoolState,
} from "@alter/chain";
import { createDb, schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { fail } from "./env-file.js";


loadRootEnv();
if (!demoMode()) fail("seed-history", demoModeOffMessage("Seeding demo history"));
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const force = process.argv.includes("--force");
const rounds = Number(args[0] ?? 16);
const sizeHbar = Number(args[1] ?? 1);
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 30 || !(sizeHbar > 0 && sizeHbar <= 5)) {
  fail("seed-history", "usage: seed-history [rounds 1-30] [sizeHbar up to 5] [--force]");
}

// The dip varies a little from round to round, as a real market would.
const DIPS = [0.5, 0.55, 0.45, 0.6, 0.5];
// Rounds after which the owner also makes a buy that follows no drop.
const NOISE_AFTER = new Set([2, 6, 10, 13].filter((n) => n < rounds));
const NOISE_SIZES = [0.6, 1.4, 0.8, 1.2];
const GAS_BUY = 300_000;
const GAS_SELL = 1_500_000;
const SETTLE_MS = 5_000;
const QUIET_MS = 75_000;

const tokenId = requireEnv("SAUCE_TOKEN_ID");
const ownerId = requireEnv("OWNER_ACCOUNT_ID");
const moverId = requireEnv("MARKET_MOVER_ACCOUNT_ID");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hbar = (tinybar: bigint | number) => (Number(tinybar) / 1e8).toFixed(4);
const toTinybar = (h: number) => BigInt(Math.round(h * 1e8));

// A worker with an armed card would trade on the staged dips. Refuse unless told otherwise.
if (!force && process.env.DATABASE_URL) {
  const handle = createDb(process.env.DATABASE_URL);
  try {
    if (await handle.ping()) {
      const armed = await handle.db.select({ id: schema.cards.id }).from(schema.cards).where(eq(schema.cards.status, "armed"));
      if (armed.length > 0) {
        fail("seed-history", `${armed.length} card(s) are armed. Pause them or stop the worker first, or pass --force.`);
      }
    }
  } finally {
    await handle.close();
  }
}

const logPath = fileURLToPath(new URL("../docs/seed_run.md", import.meta.url));
mkdirSync(fileURLToPath(new URL("../docs/", import.meta.url)), { recursive: true });
if (!existsSync(logPath)) {
  writeFileSync(
    logPath,
    `# Seed run: seeded demo data\n\nReal Hedera testnet swaps made by \`scripts/seed-history.ts\`. The owner's swaps carry the memo \`${SEED_MEMO}\`.\nThe price drops were made by the market-mover account. This is staged demo history, not real trading.\n\n| Time (UTC) | Round | Who | What | Transaction |\n|---|---|---|---|---|\n`,
  );
}
const record = (round: number | string, who: string, what: string, txId: string) => {
  appendFileSync(logPath, `| ${new Date().toISOString()} | ${round} | ${who} | ${what} | ${hashscanTx(txId)} |\n`);
  console.log(`  [${round}] ${who}: ${what}  ${txId}`);
};

const owner = makeClient(ownerId, requireEnv("OWNER_KEY"));
const mover = makeClient(moverId, requireEnv("MARKET_MOVER_KEY"));

async function associate(client: Client, accountId: string) {
  try {
    const res = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([tokenId]).execute(client);
    await res.getReceipt(client);
    console.log(`associated ${accountId} with the token`);
  } catch (err) {
    if (!String(err).includes("TOKEN_ALREADY_ASSOCIATED")) throw err;
  }
}

try {
  const [ownerInfo, moverInfo, start] = await Promise.all([getAccount(ownerId), getAccount(moverId), getPool(tokenId)]);
  const { token } = start;
  const units = (n: bigint) => (Number(n) / 10 ** token.decimals).toFixed(2);
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 300);
  const path = [whbarAddress(), token.address];

  // Budget checks before the first transaction.
  const buys = rounds + NOISE_AFTER.size;
  const ownerNeeds = toTinybar(buys * (sizeHbar + 1.2) + 3);
  if (BigInt(ownerInfo.balance.balance) < ownerNeeds) {
    fail("seed-history", `the owner needs about ${hbar(ownerNeeds)} HBAR for ${buys} buys and has ${hbar(ownerInfo.balance.balance)}.`);
  }
  const biggestDip = tokenInForPriceDrop(start.reserveToken, Math.max(...DIPS));
  const moverTokens = await getTokenBalance(moverId, tokenId);
  if (moverTokens < (biggestDip * 11n) / 10n) {
    fail("seed-history", `the market mover needs about ${units((biggestDip * 11n) / 10n)} ${token.symbol} and holds ${units(moverTokens)}. Run: market-mover 0.3 (buys some).`);
  }
  const moverNeeds = hbarInForPriceRise(start.reserveHbar, Math.max(...DIPS)) + toTinybar(rounds * 4 + 10);
  if (BigInt(moverInfo.balance.balance) < moverNeeds) {
    fail("seed-history", `the market mover needs about ${hbar(moverNeeds)} HBAR and has ${hbar(moverInfo.balance.balance)}.`);
  }

  console.log(`SEEDED DEMO DATA: ${rounds} dip rounds, ${sizeHbar} HBAR per buy, ${NOISE_AFTER.size} extra buys. About ${Math.round((buys * 25 + rounds * QUIET_MS / 1000 + NOISE_AFTER.size * QUIET_MS / 1000) / 60)} minutes.`);
  console.log(`pool at start: 1 ${token.symbol} = ${start.priceHbar.toFixed(8)} HBAR`);

  await associate(owner, ownerId);
  const router = await getAccount(routerAddress());
  const allowance = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(tokenId, moverId, router.account, Number(biggestDip * BigInt(rounds + 2)))
    .execute(mover);
  await allowance.getReceipt(mover);

  const ownerBuy = async (round: number | string, amount: number, what: string) => {
    const amountIn = toTinybar(amount);
    const minOut = minOutForSlippage(await quoteHbarToToken(amountIn, token.address), 200);
    const tx = await sendContractTx(owner, routerAddress(), routerAbi as Abi, "swapExactETHForTokens", [minOut, path, ownerInfo.evm_address, deadline()], {
      gas: GAS_BUY,
      payableTinybar: amountIn,
      memo: SEED_MEMO,
    });
    if (!tx.ok) throw new Error(`owner buy failed: ${tx.status} ${tx.revert ?? ""}`);
    record(round, "owner", what, tx.txId);
  };

  /** Return the pool price to `target` with one mover swap. Small differences are left alone. */
  const restore = async (round: number | string, target: number) => {
    const now: PoolState = await getPool(tokenId);
    const pct = (target / now.priceHbar - 1) * 100;
    if (pct < 0.02) return;
    const amountIn = hbarInForPriceRise(now.reserveHbar, pct);
    const tx = await sendContractTx(mover, routerAddress(), routerAbi as Abi, "swapExactETHForTokens", [1n, path, moverInfo.evm_address as Address, deadline()], {
      gas: GAS_BUY,
      payableTinybar: amountIn,
    });
    if (!tx.ok) throw new Error(`mover buy-back failed: ${tx.status} ${tx.revert ?? ""}`);
    record(round, "market mover", `buys back with ${hbar(amountIn)} HBAR (price up ${pct.toFixed(2)}%)`, tx.txId);
  };

  for (let round = 1; round <= rounds; round++) {
    const dipPct = DIPS[(round - 1) % DIPS.length]!;
    const before = await getPool(tokenId);

    const sell = tokenInForPriceDrop(before.reserveToken, dipPct);
    const dip = await sendContractTx(mover, routerAddress(), routerAbi as Abi, "swapExactTokensForETH", [sell, 1n, [token.address, whbarAddress()], moverInfo.evm_address as Address, deadline()], { gas: GAS_SELL });
    if (!dip.ok) throw new Error(`mover dip failed: ${dip.status} ${dip.revert ?? ""}`);
    record(round, "market mover", `sells ${units(sell)} ${token.symbol} (price down ${dipPct}%)`, dip.txId);

    await sleep(SETTLE_MS);
    await ownerBuy(round, sizeHbar, `SEEDED: buys ${token.symbol} with ${sizeHbar} HBAR after the drop`);
    await sleep(SETTLE_MS);
    await restore(round, before.priceHbar);

    if (NOISE_AFTER.has(round)) {
      await sleep(QUIET_MS);
      const size = NOISE_SIZES[[...NOISE_AFTER].indexOf(round) % NOISE_SIZES.length]!;
      await ownerBuy(`${round}+`, size, `SEEDED: buys ${token.symbol} with ${size} HBAR, no drop before it`);
    }
    if (round < rounds) await sleep(QUIET_MS);
  }

  await sleep(SETTLE_MS);
  const end = await getPool(tokenId);
  const [o, m] = await Promise.all([getAccount(ownerId), getAccount(moverId)]);
  console.log(`pool at end: 1 ${token.symbol} = ${end.priceHbar.toFixed(8)} HBAR (start ${start.priceHbar.toFixed(8)})`);
  console.log(`owner ${hbar(o.balance.balance)} HBAR, market mover ${hbar(m.balance.balance)} HBAR`);
  console.log(`log: docs/seed_run.md`);
} finally {
  owner.close();
  mover.close();
}
