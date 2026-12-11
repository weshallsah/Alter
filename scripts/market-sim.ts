// A small crowd of trader bots that keep the testnet SaucerSwap HBAR/token pool busy, so the Alter agent
// has a live market to read and trade in. TESTNET only, disclosed in the README: these are test accounts
// trading test HBAR, not a real market and not part of the agent.
//
//   pnpm --filter @alter/scripts market-sim setup [bots=5] [hbarEach=40]   make the bot accounts, paid by MARKET_MOVER
//   pnpm --filter @alter/scripts market-sim grow [total=10] [hbarEach=5]    add bots up to `total`, paid by the richest BOT (not your wallets)
//   pnpm --filter @alter/scripts market-sim liquidate [token]               every bot sells what it holds of the token, to get its HBAR back
//   pnpm --filter @alter/scripts market-sim rebalance                       level HBAR out between the bots
//   pnpm --filter @alter/scripts market-sim run [minutes=30] [token]        run them (Ctrl+C stops all of them)
//   pnpm --filter @alter/scripts market-sim pools                           shallow HBAR pools, where the bots can swing the price a lot
//   pnpm --filter @alter/scripts market-sim status                          balances and pool price
//   pnpm --filter @alter/scripts market-sim drain                           send the bots' HBAR back to MARKET_MOVER
//
// Bot keys live in scripts/out/sim-bots.json (git-ignored) and are never printed. `run` signs only with the
// bots' own keys: it never touches OWNER_KEY or MARKET_MOVER_KEY (only `setup` and `drain` use MARKET_MOVER
// to move HBAR in and out, once).
// Each bot has a style. Now and then the crowd moves together in a "wave" (everyone buys, or everyone sells,
// for a minute or so), which is what moves a deep pool visibly. Bots trade back toward the start price once it
// strays past the drift limit, so the crowd moves the price without running it away.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AccountAllowanceApproveTransaction, AccountCreateTransaction, Hbar, PrivateKey, TransferTransaction, type Client } from "@hashgraph/sdk";
import type { Abi } from "viem";
import {
  assertTestnet,
  getAccount,
  getPool,
  getTokenBalance,
  hashscanTx,
  hbarInForPriceRise,
  makeClient,
  requireEnv,
  routerAbi,
  routerAddress,
  sendContractTx,
  tokenInForPriceDrop,
  whbarAddress,
  type Address,
} from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";
import { associate, deadline, GAS_BUY, GAS_SELL, sleep } from "./mover-lib.js";
import { fail } from "./env-file.js";

loadRootEnv();
assertTestnet();

const FILE = fileURLToPath(new URL("./out/sim-bots.json", import.meta.url));
/** How far the price may stray from the run's start: wide in a shallow pool, narrow in a deep one. */
const driftLimit = (reserveHbar: bigint) => (Number(reserveHbar) / 1e8 < 2_000 ? 12 : 1.5);
const KEEP_HBAR = 3; // a bot never buys below this, so it can always pay the fee to sell back

/** A wave the whole crowd joins: `side` until `until` (ms). Null between waves. */
let wave: { side: "buy" | "sell"; until: number } | null = null;

type Style = "noise" | "momentum" | "contrarian" | "whale";
interface Bot {
  name: string;
  style: Style;
  accountId: string;
  /** DER-encoded ECDSA private key. */
  key: string;
}

const STYLES: Style[] = ["noise", "momentum", "contrarian", "noise", "whale"];
const NAMES = ["Ada", "Bram", "Cleo", "Dev", "Esme", "Finn", "Gus", "Hana"];

const load = (): Bot[] => (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as Bot[]) : []);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const stamp = () => new Date().toLocaleTimeString();

async function setup(count: number, hbarEach: number) {
  if (!Number.isInteger(count) || count < 1 || count > 8 || !(hbarEach >= 10 && hbarEach <= 100)) {
    fail("market-sim", "usage: setup [bots 1-8] [hbarEach 10-100]");
  }
  const payerId = requireEnv("MARKET_MOVER_ACCOUNT_ID");
  const payer = makeClient(payerId, requireEnv("MARKET_MOVER_KEY"));
  const bots = load();
  try {
    const have = BigInt((await getAccount(payerId)).balance.balance);
    const need = BigInt(Math.round((count - bots.length) * (hbarEach + 1) * 1e8));
    if (need > have - 50n * 100_000_000n) fail("market-sim", `MARKET_MOVER holds ${Number(have) / 1e8} HBAR, not enough to fund ${count - bots.length} more bots.`);
    for (let i = bots.length; i < count; i++) {
      const key = PrivateKey.generateECDSA();
      const res = await new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(hbarEach)).setMaxAutomaticTokenAssociations(10).execute(payer);
      const accountId = (await res.getReceipt(payer)).accountId!.toString();
      bots.push({ name: NAMES[i % NAMES.length]!, style: STYLES[i % STYLES.length]!, accountId, key: key.toStringDer() });
      mkdirSync(fileURLToPath(new URL("./out", import.meta.url)), { recursive: true });
      writeFileSync(FILE, JSON.stringify(bots, null, 2));
      console.log(`bot ${bots[i]!.name} (${bots[i]!.style}) ${accountId} funded with ${hbarEach} HBAR  ${hashscanTx(res.transactionId.toString())}`);
    }
  } finally {
    payer.close();
  }
}

/** One bot's trading loop. Returns when the signal aborts. */
async function runBot(bot: Bot, tokenId: string, anchor: number, limit: number, signal: AbortSignal, log: (s: string) => void) {
  const client: Client = makeClient(bot.accountId, bot.key);
  const info = await getAccount(bot.accountId);
  const to = info.evm_address as Address;
  const router = await getAccount(routerAddress());
  if ((await getTokenBalance(bot.accountId, tokenId)) === 0n) {
    // Already associated, or too poor to pay for it: either way carry on; a bot that cannot trade says so below.
    await associate(client, bot.accountId, tokenId).catch(() => undefined);
  }
  const seen: number[] = [];
  let trades = 0;
  let failures = 0;

  /** Buy so the price rises about `percent`, never spending more than a third of what the bot can spare (a half in a wave). */
  async function buy(percent: number, share = 3n) {
    const pool = await getPool(tokenId);
    const spare = BigInt((await getAccount(bot.accountId)).balance.balance) - BigInt(KEEP_HBAR * 1e8);
    let amountIn = hbarInForPriceRise(pool.reserveHbar, percent);
    if (amountIn > spare / share) amountIn = spare / share;
    if (amountIn < 10_000_000n) return `${bot.name} is low on HBAR, skips`;
    const tx = await sendContractTx(client, routerAddress(), routerAbi as Abi, "swapExactETHForTokens", [1n, [whbarAddress(), pool.token.address], to, deadline()], { gas: GAS_BUY, payableTinybar: amountIn });
    return tx.ok ? `${bot.name} buys ${(Number(amountIn) / 1e8).toFixed(2)} HBAR of ${pool.token.symbol}  ${hashscanTx(tx.txId)}` : `${bot.name} buy failed: ${tx.status}`;
  }

  /** Sell so the price falls about `percent`, as far as the bot's tokens go; with none held, buy instead. */
  async function sell(percent: number, share = 3n) {
    const pool = await getPool(tokenId);
    const held = await getTokenBalance(bot.accountId, tokenId);
    let amountIn = tokenInForPriceDrop(pool.reserveToken, percent);
    if (amountIn > held) amountIn = held;
    if (amountIn <= 0n) return buy(percent, share);
    if (BigInt((await getAccount(bot.accountId)).balance.balance) < 200_000_000n) return `${bot.name} holds too little HBAR to pay the fee, skips`;
    const ok = await new AccountAllowanceApproveTransaction().approveTokenAllowance(tokenId, bot.accountId, router.account, Number(amountIn)).execute(client);
    await ok.getReceipt(client);
    const tx = await sendContractTx(client, routerAddress(), routerAbi as Abi, "swapExactTokensForETH", [amountIn, 1n, [pool.token.address, whbarAddress()], to, deadline()], { gas: GAS_SELL });
    return tx.ok ? `${bot.name} sells ${(Number(amountIn) / 10 ** pool.token.decimals).toFixed(2)} ${pool.token.symbol}  ${hashscanTx(tx.txId)}` : `${bot.name} sell failed: ${tx.status}`;
  }

  try {
    while (!signal.aborted) {
      // Whales wait longer between trades; noise trades most often.
      await sleep(bot.style === "whale" ? rand(60_000, 150_000) : bot.style === "noise" ? rand(8_000, 30_000) : rand(20_000, 60_000));
      if (signal.aborted) break;
      try {
        const price = (await getPool(tokenId)).priceHbar;
        seen.push(price);
        if (seen.length > 8) seen.shift();
        const drift = ((price - anchor) / anchor) * 100;
        let side: "buy" | "sell" = Math.random() < 0.5 ? "buy" : "sell";
        const trend = seen.length >= 4 ? price - seen[0]! : 0;
        if (bot.style === "momentum" && trend !== 0) side = trend > 0 ? "buy" : "sell";
        if (bot.style === "contrarian" && trend !== 0) side = trend > 0 ? "sell" : "buy";
        // Past the drift limit every bot trades back toward the start price, never further away.
        if (Math.abs(drift) > limit) side = drift > 0 ? "sell" : "buy";
        // Price impact per trade, in percent: small for noise, big for whales, bigger still when the crowd moves together.
        let size = bot.style === "whale" ? rand(2, 4) : rand(0.2, 1.5);
        let share = 3n;
        if (wave && Date.now() < wave.until && Math.abs(drift) <= limit) {
          side = wave.side;
          size = rand(3, 6);
          share = 2n;
        }
        log(`${stamp()} ${await (side === "buy" ? buy(size, share) : sell(size, share))}`);
        trades++;
        failures = 0;
      } catch (err) {
        log(`${stamp()} ${bot.name}: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
        if (++failures >= 5) {
          log(`${stamp()} ${bot.name} stops after 5 failures in a row`);
          break;
        }
      }
    }
  } finally {
    client.close();
    log(`${stamp()} ${bot.name} done, ${trades} trades`);
  }
}

async function run(minutes: number, tokenId: string) {
  const bots = load();
  if (bots.length === 0) fail("market-sim", "no bots yet. Run: market-sim setup");
  if (!(minutes > 0 && minutes <= 240)) fail("market-sim", "minutes must be between 1 and 240");
  const anchor = (await getPool(tokenId)).priceHbar;
  const limit = driftLimit((await getPool(tokenId)).reserveHbar);
  console.log(`${bots.length} bots, ${minutes} min, start price 1 token = ${anchor.toFixed(8)} HBAR (pulled back past ±${limit}%)`);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), minutes * 60_000);
  process.on("SIGINT", () => {
    console.log("\nstopping, letting each bot finish its current trade");
    stop.abort();
  });
  // Every few minutes the crowd leans one way for about a minute; the drift guard then pulls it back.
  const waves = (async () => {
    let next: "buy" | "sell" = Math.random() < 0.5 ? "buy" : "sell";
    while (!stop.signal.aborted) {
      await sleep(rand(60_000, 150_000));
      if (stop.signal.aborted) break;
      wave = { side: next, until: Date.now() + rand(50_000, 90_000) };
      console.log(`${stamp()} wave: everyone ${next === "buy" ? "buys" : "sells"}`);
      next = next === "buy" ? "sell" : "buy";
    }
  })();
  // One bot failing for good never stops the others.
  await Promise.all([...bots.map((b) => runBot(b, tokenId, anchor, limit, stop.signal, console.log).catch((e) => console.log(`${b.name} stopped: ${String(e).slice(0, 100)}`))), waves]);
  clearTimeout(timer);
  const end = (await getPool(tokenId)).priceHbar;
  console.log(`end price 1 token = ${end.toFixed(8)} HBAR (${(((end - anchor) / anchor) * 100).toFixed(2)}% from the start)`);
}

/** Pools with little HBAR in them move a lot for a few HBAR. Read from SaucerSwap's public testnet list. */
async function pools() {
  const res = await fetch("https://test-api.saucerswap.finance/pools");
  if (!res.ok) fail("market-sim", `SaucerSwap pool list answered ${res.status}`);
  const whbar = requireEnv("WHBAR_TOKEN_ID");
  const rows = ((await res.json()) as { tokenA: { id: string; symbol: string; decimals: number }; tokenB: { id: string; symbol: string; decimals: number }; tokenReserveA: string; tokenReserveB: string }[])
    .map((p) => {
      const hbarIsA = p.tokenA.id === whbar;
      if (!hbarIsA && p.tokenB.id !== whbar) return null;
      const token = hbarIsA ? p.tokenB : p.tokenA;
      const hbar = Number(hbarIsA ? p.tokenReserveA : p.tokenReserveB) / 1e8;
      const units = Number(hbarIsA ? p.tokenReserveB : p.tokenReserveA) / 10 ** token.decimals;
      return { id: token.id, symbol: token.symbol, hbar, units };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null && r.hbar >= 60 && r.hbar <= 1500 && r.units >= 1_000 && r.units < 1e12)
    .sort((a, b) => b.hbar - a.hbar);
  console.log("token id      symbol    HBAR in pool   tokens in pool   ~HBAR to move the price 5%");
  for (const r of rows.slice(0, 25)) console.log(`${r.id.padEnd(13)} ${r.symbol.padEnd(9)} ${r.hbar.toFixed(0).padStart(12)} ${r.units.toFixed(0).padStart(16)} ${(r.hbar * 0.0247).toFixed(1).padStart(14)}`);
}

async function status(tokenId: string) {
  const pool = await getPool(tokenId);
  console.log(`pool: 1 ${pool.token.symbol} = ${pool.priceHbar.toFixed(8)} HBAR, ${(Number(pool.reserveHbar) / 1e8).toFixed(1)} HBAR deep`);
  for (const b of load()) {
    const acc = await getAccount(b.accountId);
    const held = await getTokenBalance(b.accountId, tokenId);
    console.log(`  ${b.name.padEnd(5)} ${b.style.padEnd(10)} ${b.accountId}  ${(acc.balance.balance / 1e8).toFixed(2)} HBAR  ${(Number(held) / 10 ** pool.token.decimals).toFixed(2)} ${pool.token.symbol}`);
  }
}

/** Add bots up to `total`; the richest existing bot pays, so no outside wallet is touched. */
async function grow(total: number, hbarEach: number) {
  const bots = load();
  if (bots.length === 0) fail("market-sim", "no bots yet. Run: market-sim setup first");
  if (!Number.isInteger(total) || total <= bots.length || total > 12 || !(hbarEach >= 1 && hbarEach <= 20)) fail("market-sim", `usage: grow <total ${bots.length + 1}-12> [hbarEach 1-20]`);
  for (let i = bots.length; i < total; i++) {
    const bal = new Map<string, number>();
    for (const b of bots) bal.set(b.accountId, Number((await getAccount(b.accountId)).balance.balance) / 1e8);
    const payer = [...bots].sort((x, y) => bal.get(y.accountId)! - bal.get(x.accountId)!)[0]!;
    if (bal.get(payer.accountId)! < hbarEach + 4) fail("market-sim", `the richest bot (${payer.name}) holds ${bal.get(payer.accountId)!.toFixed(1)} HBAR; not enough to fund another. Run liquidate first.`);
    const client = makeClient(payer.accountId, payer.key);
    try {
      const key = PrivateKey.generateECDSA();
      const res = await new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(Hbar.fromTinybars(Math.floor(hbarEach * 1e8))).setMaxAutomaticTokenAssociations(10).execute(client);
      const accountId = (await res.getReceipt(client)).accountId!.toString();
      bots.push({ name: NAMES[i % NAMES.length]! + (i >= NAMES.length ? "2" : ""), style: STYLES[i % STYLES.length]!, accountId, key: key.toStringDer() });
      writeFileSync(FILE, JSON.stringify(bots, null, 2));
      console.log(`bot ${bots[i]!.name} (${bots[i]!.style}) ${accountId} funded with ${hbarEach} HBAR by ${payer.name}`);
    } finally {
      client.close();
    }
    await sleep(3_000);
  }
}

/** Every bot sells all of `tokenId` it holds, so its value is HBAR again. */
async function liquidate(tokenId: string) {
  const router = await getAccount(routerAddress());
  const { token } = await getPool(tokenId);
  for (const b of load()) {
    const held = await getTokenBalance(b.accountId, tokenId);
    if (held === 0n) continue;
    const client = makeClient(b.accountId, b.key);
    try {
      const info = await getAccount(b.accountId);
      if (Number(info.balance.balance) < 200_000_000) {
        console.log(`${b.name} holds ${(Number(held) / 10 ** token.decimals).toFixed(0)} ${token.symbol} but under 2 HBAR for the fee: run rebalance first`);
        continue;
      }
      // Sell in pieces of at most about 3% price impact so one bot does not crash the pool in a single trade.
      let left = held;
      while (left > 0n) {
        const pool = await getPool(tokenId);
        const chunk = left < tokenInForPriceDrop(pool.reserveToken, 3) ? left : tokenInForPriceDrop(pool.reserveToken, 3);
        const ok = await new AccountAllowanceApproveTransaction().approveTokenAllowance(tokenId, b.accountId, router.account, Number(chunk)).execute(client);
        await ok.getReceipt(client);
        const tx = await sendContractTx(client, routerAddress(), routerAbi as Abi, "swapExactTokensForETH", [chunk, 1n, [pool.token.address, whbarAddress()], info.evm_address as Address, deadline()], { gas: GAS_SELL });
        if (!tx.ok) {
          console.log(`${b.name} sell failed: ${tx.status}`);
          break;
        }
        left -= chunk;
        console.log(`${b.name} sold ${(Number(chunk) / 10 ** token.decimals).toFixed(0)} ${token.symbol}  ${hashscanTx(tx.txId)}`);
        await sleep(4_000);
      }
    } finally {
      client.close();
    }
  }
}

/** Level HBAR out: bots above the average send their extra to bots below it. */
async function rebalance() {
  const bots = load();
  const bal = new Map<string, number>();
  for (const b of bots) bal.set(b.accountId, Number((await getAccount(b.accountId)).balance.balance) / 1e8);
  const avg = [...bal.values()].reduce((a, c) => a + c, 0) / bots.length;
  console.log(`${bots.length} bots, ${[...bal.values()].reduce((a, c) => a + c, 0).toFixed(1)} HBAR in all, ${avg.toFixed(1)} each on average`);
  for (const low of bots.filter((b) => bal.get(b.accountId)! < avg - 0.5)) {
    for (const rich of [...bots].sort((x, y) => bal.get(y.accountId)! - bal.get(x.accountId)!)) {
      const need = avg - bal.get(low.accountId)!;
      const give = Math.min(need, bal.get(rich.accountId)! - avg - 0.1);
      if (give < 0.5 || rich.accountId === low.accountId) continue;
      const client = makeClient(rich.accountId, rich.key);
      try {
        const res = await new TransferTransaction().addHbarTransfer(rich.accountId, Hbar.fromTinybars(-Math.floor(give * 1e8))).addHbarTransfer(low.accountId, Hbar.fromTinybars(Math.floor(give * 1e8))).execute(client);
        await res.getReceipt(client);
        bal.set(rich.accountId, bal.get(rich.accountId)! - give);
        bal.set(low.accountId, bal.get(low.accountId)! + give);
        console.log(`${rich.name} -> ${low.name}: ${give.toFixed(2)} HBAR`);
      } finally {
        client.close();
      }
      if (bal.get(low.accountId)! >= avg - 0.5) break;
    }
  }
}

/** Move HBAR between the bots: the richest one tops up any bot under 8 HBAR, keeping 8 for itself. */
async function topup() {
  const bots = load();
  const bal = new Map<string, number>();
  for (const b of bots) bal.set(b.accountId, Number((await getAccount(b.accountId)).balance.balance) / 1e8);
  for (const low of bots.filter((b) => bal.get(b.accountId)! < 8)) {
    const rich = [...bots].sort((x, y) => bal.get(y.accountId)! - bal.get(x.accountId)!)[0]!;
    const give = Math.min(8 - bal.get(low.accountId)!, bal.get(rich.accountId)! - 8);
    if (give < 1) continue;
    const client = makeClient(rich.accountId, rich.key);
    try {
      const res = await new TransferTransaction().addHbarTransfer(rich.accountId, Hbar.fromTinybars(-Math.floor(give * 1e8))).addHbarTransfer(low.accountId, Hbar.fromTinybars(Math.floor(give * 1e8))).execute(client);
      await res.getReceipt(client);
      bal.set(rich.accountId, bal.get(rich.accountId)! - give);
      bal.set(low.accountId, bal.get(low.accountId)! + give);
      console.log(`${rich.name} -> ${low.name}: ${give.toFixed(2)} HBAR`);
    } finally {
      client.close();
    }
  }
}

/** Send each bot's spare HBAR back to MARKET_MOVER. Tokens are left where they are. */
async function drain() {
  const payerId = requireEnv("MARKET_MOVER_ACCOUNT_ID");
  for (const b of load()) {
    const client = makeClient(b.accountId, b.key);
    try {
      const spare = Number((await getAccount(b.accountId)).balance.balance) / 1e8 - 2;
      if (spare < 1) continue;
      const res = await new TransferTransaction().addHbarTransfer(b.accountId, Hbar.fromTinybars(-Math.floor(spare * 1e8))).addHbarTransfer(payerId, Hbar.fromTinybars(Math.floor(spare * 1e8))).execute(client);
      await res.getReceipt(client);
      console.log(`${b.name} returned ${spare.toFixed(2)} HBAR  ${hashscanTx(res.transactionId.toString())}`);
    } finally {
      client.close();
    }
  }
}

const [cmd = "", a, b] = process.argv.slice(2);
const token = cmd === "run" ? (b ?? requireEnv("SAUCE_TOKEN_ID")) : requireEnv("SAUCE_TOKEN_ID");
if (cmd === "setup") await setup(Number(a ?? 5), Number(b ?? 40));
else if (cmd === "run") await run(Number(a ?? 30), token);
else if (cmd === "pools") await pools();
else if (cmd === "status") await status(a ?? token);
else if (cmd === "drain") await drain();
else if (cmd === "topup") await topup();
else if (cmd === "grow") await grow(Number(a ?? 10), Number(b ?? 5));
else if (cmd === "liquidate") await liquidate(a ?? token);
else if (cmd === "rebalance") await rebalance();
else fail("market-sim", "usage: market-sim setup|grow|run|pools|status|topup|rebalance|liquidate|drain");
process.exit(0);
