// Trade fight: several small bot traders swap the test-token pools on Base Sepolia against each other, around the clock,
// so the pools keep moving (and armed cards keep firing) while nobody is clicking. Base Sepolia (84532) only, test tokens only.
//
//   tsx trade-fight.ts                 fund the bots (first run) and fight until stopped
//   tsx trade-fight.ts --bots 8        how many bots (default 6, first run only; keys are kept in out/fight-bots.json)
//   tsx trade-fight.ts --sweep         sell every bot's tokens and send their ETH back to the deployer, then exit
//
// Stop: Ctrl+C, kill the process, or create scripts/out/trade-fight.stop (each bot finishes its current trade, then exits).
// Bots are funded from DEPLOYER_KEY. Every swap goes through the public V2 router like any other trader; nothing touches a vault.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createWalletClient, formatEther, http, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { BASE_SEPOLIA_CHAIN_ID, builderDataSuffix, erc20Abi, ethInForPriceRise, getPool, minOutForSlippage, publicClient, quoteEthToToken, quoteTokenToEth, requireEnv, routerAbi, tokenInForPriceDrop } from "@alter/chain";
import { loadEnvFiles } from "./load-env.js";

loadEnvFiles();
const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const BOTS_FILE = new URL("fight-bots.json", OUT);
const STOP_FILE = new URL("trade-fight.stop", OUT);
const LOG_FILE = new URL("trade-fight.log", OUT);

const FUND_ETH = parseEther("0.004"); // per bot
const REFILL_BELOW = parseEther("0.0008"); // top a bot back up when its ETH falls under this
const GAS_RESERVE = parseEther("0.0002");
const DEPLOYER_FLOOR = parseEther("0.015"); // never fund below this
const MAX_DRIFT = 0.25; // past +-25% from the start price, every bot pushes back

type Style = "noise" | "momentum" | "contrarian" | "whale";
const STYLES: Style[] = ["noise", "momentum", "contrarian", "noise", "whale", "contrarian", "momentum", "noise"];
const NAMES = ["Ada", "Bram", "Cleo", "Dev", "Esme", "Finn", "Gus", "Hana"];

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const opt = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

const log = (line: string) => {
  const l = `${new Date().toISOString()} ${line}`;
  console.log(l);
  try { appendFileSync(LOG_FILE, l + "\n"); } catch { /* ignore */ }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const stopping = () => existsSync(STOP_FILE);

const client = publicClient();
const chainId = await client.getChainId();
if (chainId !== BASE_SEPOLIA_CHAIN_ID) { console.error(`chain id ${chainId} is not Base Sepolia. Refusing.`); process.exit(1); }
const router = requireEnv("V2_ROUTER") as Address;
const weth = requireEnv("WETH") as Address;
const suffix = builderDataSuffix(process.env.BUILDER_CODE);
const walletFor = (key: Hex) => createWalletClient({ account: privateKeyToAccount(key), chain: baseSepolia, transport: http(process.env.BASE_RPC_URL), dataSuffix: suffix });
const deployer = walletFor(requireEnv("DEPLOYER_KEY") as Hex);

const tokens = (JSON.parse(readFileSync(new URL("../docs/base/deployed.json", import.meta.url), "utf8")) as { tokens: { symbol: string; address: Address }[] }).tokens;

type BotRec = { name: string; style: Style; key: Hex };
let bots: BotRec[];
if (existsSync(BOTS_FILE)) bots = JSON.parse(readFileSync(BOTS_FILE, "utf8")) as BotRec[];
else {
  const n = Math.min(8, Math.max(2, Number(opt("--bots") ?? 6)));
  bots = Array.from({ length: n }, (_, i) => ({ name: NAMES[i]!, style: STYLES[i]!, key: generatePrivateKey() }));
  writeFileSync(BOTS_FILE, JSON.stringify(bots, null, 2));
  log(`created ${n} bot keys in scripts/out/fight-bots.json (gitignored)`);
}

const wait = async (hash: Hex) => {
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") throw new Error(`reverted ${hash}`);
  return r;
};
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 300);
const tokenBal = (t: Address, who: Address) => client.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [who] }) as Promise<bigint>;

let fundLock: Promise<unknown> = Promise.resolve(); // one deployer, one nonce: fund bots one at a time
function fund(addr: Address, name: string) {
  const run = fundLock.then(() => fundNow(addr, name));
  fundLock = run.catch(() => undefined);
  return run;
}
async function fundNow(addr: Address, name: string) {
  const bal = await client.getBalance({ address: addr });
  if (bal >= REFILL_BELOW) return;
  const dep = await client.getBalance({ address: deployer.account.address });
  if (dep - FUND_ETH < DEPLOYER_FLOOR) { log(`${name}: deployer has ${formatEther(dep)} ETH, not funding (floor ${formatEther(DEPLOYER_FLOOR)})`); return; }
  await wait(await deployer.sendTransaction({ to: addr, value: FUND_ETH }));
  log(`${name}: funded ${formatEther(FUND_ETH)} ETH`);
}

// --- sweep mode ---
if (flag("--sweep")) {
  for (const b of bots) {
    const w = walletFor(b.key);
    const me = w.account.address;
    for (const t of tokens) {
      const amt = await tokenBal(t.address, me);
      if (amt === 0n) continue;
      try {
        await wait(await w.writeContract({ address: t.address, abi: erc20Abi, functionName: "approve", args: [router, amt] }));
        const q = await quoteTokenToEth(amt, t.address, client);
        await wait(await w.writeContract({ address: router, abi: routerAbi, functionName: "swapExactTokensForETH", args: [amt, minOutForSlippage(q, 300), [t.address, weth], me, deadline()] }));
        log(`${b.name}: sold ${amt} ${t.symbol} units`);
      } catch (e) { log(`${b.name}: sweep sell ${t.symbol} failed: ${(e as Error).message.split("\n")[0]}`); }
    }
    const bal = await client.getBalance({ address: me });
    const gasCost = 21_000n * (await client.getGasPrice()) * 3n;
    if (bal > gasCost) {
      await wait(await w.sendTransaction({ to: deployer.account.address, value: bal - gasCost }));
      log(`${b.name}: returned ${formatEther(bal - gasCost)} ETH to deployer`);
    }
  }
  process.exit(0);
}

// --- fight mode ---
rmSync(STOP_FILE, { force: true });
const anchor = new Map<Address, number>(); // start price per token
const last = new Map<Address, number[]>(); // recent prices per token, shared by all bots
for (const t of tokens) { const p = await getPool(t.address, client); anchor.set(t.address, p.priceEth); last.set(t.address, [p.priceEth]); }
log(`fight starts: ${bots.length} bots, ${tokens.map((t) => `${t.symbol}=${anchor.get(t.address)!.toFixed(6)}`).join(" ")}`);

let trades = 0;
const approved = new Set<string>();

function decide(style: Style, t: Address, price: number): { side: "buy" | "sell"; pct: number } {
  const drift = Math.log(price / anchor.get(t)!);
  const hist = last.get(t)!;
  const trend = hist.length >= 2 ? Math.sign(hist[hist.length - 1]! - hist[Math.max(0, hist.length - 4)]!) : 0;
  if (drift > MAX_DRIFT) return { side: "sell", pct: rand(0.5, 1.5) };
  if (drift < -MAX_DRIFT) return { side: "buy", pct: rand(0.5, 1.5) };
  let pBuy = 0.5 - drift * 1.5; // everyone leans gently back toward the start price
  if (style === "momentum") pBuy += 0.25 * trend;
  if (style === "contrarian") pBuy -= 0.25 * trend + drift * 2;
  pBuy = Math.min(0.9, Math.max(0.1, pBuy));
  const pct = style === "whale" ? rand(1.5, 3.5) : style === "momentum" ? rand(0.3, 1.2) : rand(0.15, 0.9);
  return { side: Math.random() < pBuy ? "buy" : "sell", pct };
}

async function botLoop(b: BotRec) {
  const w = walletFor(b.key);
  const me = w.account.address;
  await sleep(rand(0, 20_000)); // stagger the start
  let fails = 0;
  while (!stopping()) {
    try {
      await fund(me, b.name);
      const t = tokens[Math.floor(Math.random() * tokens.length)]!;
      const pool = await getPool(t.address, client);
      last.get(t.address)!.push(pool.priceEth);
      if (last.get(t.address)!.length > 20) last.get(t.address)!.shift();
      let { side, pct } = decide(b.style, t.address, pool.priceEth);
      const ethBal = await client.getBalance({ address: me });
      const held = await tokenBal(t.address, me);
      let ethIn = ethInForPriceRise(pool.reserveEth, pct);
      let tokIn = tokenInForPriceDrop(pool.reserveToken, pct);
      if (side === "sell" && held === 0n) side = "buy";
      if (side === "buy" && ethBal < ethIn + GAS_RESERVE) {
        if (held > 0n) side = "sell";
        else { ethIn = ethBal > GAS_RESERVE * 2n ? ethBal - GAS_RESERVE * 2n : 0n; }
      }
      if (side === "sell" && tokIn > held) tokIn = held;
      if ((side === "buy" && ethIn === 0n) || (side === "sell" && tokIn === 0n)) { await sleep(30_000); continue; }

      let hash: Hex;
      if (side === "buy") {
        const q = await quoteEthToToken(ethIn, t.address, client);
        hash = await w.writeContract({ address: router, abi: routerAbi, functionName: "swapExactETHForTokens", args: [minOutForSlippage(q, 300), [weth, t.address], me, deadline()], value: ethIn });
      } else {
        const k = `${me}:${t.address}`;
        if (!approved.has(k)) {
          await wait(await w.writeContract({ address: t.address, abi: erc20Abi, functionName: "approve", args: [router, 2n ** 255n] }));
          approved.add(k);
        }
        const q = await quoteTokenToEth(tokIn, t.address, client);
        hash = await w.writeContract({ address: router, abi: routerAbi, functionName: "swapExactTokensForETH", args: [tokIn, minOutForSlippage(q, 300), [t.address, weth], me, deadline()] });
      }
      await wait(hash);
      const after = await getPool(t.address, client);
      trades++;
      const vsStart = ((after.priceEth / anchor.get(t.address)! - 1) * 100).toFixed(2);
      log(`#${trades} ${b.name}(${b.style}) ${side} ${t.symbol} ${side === "buy" ? formatEther(ethIn) + " ETH" : tokIn + " units"} -> ${after.priceEth.toFixed(6)} (${((after.priceEth / pool.priceEth - 1) * 100).toFixed(2)}%, ${vsStart}% vs start) ${hash}`);
      fails = 0;
    } catch (e) {
      fails++;
      log(`${b.name}: error ${(e as Error).message.split("\n")[0]}`);
      await sleep(Math.min(300_000, 10_000 * 2 ** fails));
    }
    const pause = b.style === "whale" ? rand(180_000, 420_000) : rand(25_000, 100_000);
    for (let s = 0; s < pause && !stopping(); s += 5_000) await sleep(5_000);
  }
  log(`${b.name}: stopped`);
}

process.on("SIGINT", () => { writeFileSync(STOP_FILE, "stop"); log("stopping after current trades..."); });
await Promise.all(bots.map(botLoop));
log(`fight over: ${trades} trades`);
rmSync(STOP_FILE, { force: true });
