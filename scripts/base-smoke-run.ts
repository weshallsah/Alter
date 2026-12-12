// WORK ORDER STEP 7: the scripted smoke test against the running local stack (api + worker + postgres), on Base Sepolia (84532).
//
//   tsx base-smoke-run.ts                    (= --plan) reads the chain and prints every step, every on-chain tx it WOULD send, ETH and gas, and
//                                            the plan hash. Sends nothing. Loads .env.base into the process but uses only the ADDRESS lines; no key is printed (the logger refuses to).
//   ALTER_ENV=dev ALTER_PLAN_HASH=<hash> tsx base-smoke-run.ts --execute [--no-sweep]
//
// Needs: the stack up with the worker running (`docker compose --env-file .env --env-file .env.base up -d --build`), ALTER_ENV=dev.
// The api is reached at API_URL from the SHELL (default http://127.0.0.1:3001); API_URL inside .env (a compose hostname) is ignored on purpose.
//
// The owner is a THROWAWAY account generated in memory (base-smoke-owner.ts). Its key is never written, never printed, never passed to a
// child process; every printed line and every written file is checked against it (and the session cookie, and the three static keys) first.
// There is no static owner key anywhere. The owner deploys its own vault with buildVaultDeployTx (the browser's builder), signs in with
// EIP-191 through /auth/nonce + /auth/verify, registers the vault with POST /vault/register, and signs every owner call (allow, deposit,
// ownerSwap, setAgent) with the same encoder as the browser (encodeApiCall mirrors apps/web/lib/wallet/encode.ts; a test compares them).
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createWalletClient, encodeFunctionData, formatEther, http, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { builderDataSuffix, getPool, minOutForSlippage, publicClient, quoteEthToToken, routerAbi, walletAbi } from "@alter/chain";
import { isSignInMessageFor } from "@alter/core";
import { loadEnvFiles } from "./load-env.js";
import { createThrowawayOwner, fundOwner, planSmokeOwner, setupOwnerVault, SMOKE_DAILY_CAP, SMOKE_DEPOSIT, SMOKE_OWNER_FUND, SMOKE_PER_TRADE_LIMIT, type SmokeWallet } from "./base-smoke-owner.js";
import type { PlanClient } from "./deploy-plan.js";
import {
  ApiClient,
  assertPlanHash,
  assertRunGuards,
  buildRunPlan,
  cardRef,
  charterSlippageBps,
  checkChatCard,
  createLogger,
  DEFAULT_API_URL,
  encodeApiCall,
  describeRunPlan,
  findDecision,
  habitCardInput,
  moverEthIn,
  OWNER_PLACEHOLDER,
  pollUntil,
  readChatCard,
  receiptCostWei,
  SCENARIO,
  scanUrl,
  toJson,
  ZERO,
  type ApprovalRow,
  type CardShape,
  type DecisionRow,
  type FetchLike,
  type Logger,
  type TokenRef,
} from "./smoke-run-lib.js";

const SMOKE_RUN_JSON = new URL("../docs/base/smoke-run.json", import.meta.url);
const NIGHT_LOG = new URL("../docs/base/night-log.md", import.meta.url);
const DEPLOYED_JSON = new URL("../docs/base/deployed.json", import.meta.url);

interface Deployed {
  router: Address;
  weth: Address;
  tokens: { symbol: string; address: Address }[];
}

class StopRun extends Error {}

interface TxRec {
  label: string;
  from: string;
  hash: string;
  url: string;
  status: string;
  costEth: string;
  valueEth: string;
}
interface StepRes {
  name: string;
  status: "PASS" | "FAIL";
  seconds: number;
  txs: TxRec[];
  notes: string[];
  error?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ main
async function main(): Promise<void> {
  const shellApiUrl = process.env.API_URL; // before .env can supply a compose hostname
  const argv = process.argv.slice(2);
  const execute = argv.includes("--execute");
  const noSweep = argv.includes("--no-sweep");
  if (execute && argv.includes("--plan")) throw new Error("pick one of --plan and --execute");
  loadEnvFiles(); // .env.base first, then .env (existing variables win)
  const apiUrl = (shellApiUrl || DEFAULT_API_URL).replace(/\/$/, "");

  const deployed = JSON.parse(readFileSync(DEPLOYED_JSON, "utf8")) as Deployed;
  process.env.V2_ROUTER ||= deployed.router;
  process.env.WETH ||= deployed.weth;
  const router = process.env.V2_ROUTER as Address;
  const weth = process.env.WETH as Address;

  const secrets = [process.env.DEPLOYER_KEY, process.env.MARKET_MOVER_KEY, process.env.AGENT_KEY, process.env.PROXY_SECRET].filter((s): s is string => !!s);
  const logger = createLogger((l) => console.log(l), secrets);
  const L = logger.log;

  const pub = publicClient();
  const chainId = await pub.getChainId();
  assertRunGuards({ chainId, env: process.env });
  L(`base-smoke-run: ${execute ? "EXECUTE" : "PLAN (nothing is sent)"}  chain ${chainId}  api ${apiUrl}`);

  const need = (n: string): string => process.env[n] || (() => { throw new Error(`${n} is not set (.env.base / .env)`); })();
  const addr = (n: string) => need(n) as Address;
  const [habit, over, decline] = ["tAAPL", "tNVDA", "tTSLA"].map((sym) => {
    const t = deployed.tokens.find((x) => x.symbol === sym);
    if (!t) throw new Error(`${sym} is not in docs/base/deployed.json`);
    return t;
  }) as [Deployed["tokens"][number], Deployed["tokens"][number], Deployed["tokens"][number]];
  const tokenRef = async (t: Deployed["tokens"][number]): Promise<TokenRef> => ({ symbol: t.symbol, address: t.address.toLowerCase() as Address, reserveEthWei: (await getPool(t.address, pub)).reserveEth });
  const tokens = { habit: await tokenRef(habit), over: await tokenRef(over), decline: await tokenRef(decline) };

  // The public addresses. Keys are read only at --execute, and only to sign.
  const deployerAddr = (process.env.DEPLOYER_ADDRESS || (process.env.DEPLOYER_KEY ? privateKeyToAccount(process.env.DEPLOYER_KEY as Hex).address : "")) as Address;
  const moverAddr = (process.env.MARKET_MOVER_ADDRESS || (process.env.MARKET_MOVER_KEY ? privateKeyToAccount(process.env.MARKET_MOVER_KEY as Hex).address : "")) as Address;
  const agentAddr = addr("AGENT_ADDRESS");
  if (!deployerAddr || !moverAddr) throw new Error("DEPLOYER_ADDRESS and MARKET_MOVER_ADDRESS (or their keys) are needed, from .env.base");

  // Plan: the owner steps come from planSmokeOwner with a placeholder owner (the real one does not exist until --execute).
  const placeholder = "0x000000000000000000000000000000000000dEaD" as Address;
  const ownerPlan = await planSmokeOwner(pub as unknown as PlanClient, { deployer: deployerAddr, owner: placeholder, agent: agentAddr, router, weth, tokens: [habit, over, decline].map((t) => t.address) }, process.env);
  const ownerSteps = ownerPlan.steps.map((s) => ({ ...s, what: s.what.replace(new RegExp(placeholder, "ig"), OWNER_PLACEHOLDER) }));
  const gasPrice = await pub.getGasPrice();
  const plan = buildRunPlan({ addresses: { deployer: deployerAddr, mover: moverAddr, agent: agentAddr, router, weth }, tokens, gasPrice, ownerSteps, sweep: !noSweep, apiUrl });

  L("");
  L(describeRunPlan(plan, gasPrice));
  L("");
  const bal = async (a: Address) => pub.getBalance({ address: a });
  const [dBal, mBal, aBal] = await Promise.all([bal(deployerAddr), bal(moverAddr), bal(agentAddr)]);
  L(`balances now: deployer ${formatEther(dBal)}  market mover ${formatEther(mBal)}  agent ${formatEther(aBal)} ETH`);
  const problems: string[] = [];
  if (dBal < plan.budget.deployerNeedsWei) problems.push(`the deployer holds ${formatEther(dBal)} ETH, the plan needs at least ${formatEther(plan.budget.deployerNeedsWei)}`);
  if (mBal < plan.budget.moverSpendWei * 2n + plan.budget.moverGasWei) problems.push(`the market mover holds ${formatEther(mBal)} ETH, the plan needs about ${formatEther(plan.budget.moverSpendWei * 2n + plan.budget.moverGasWei)} (spend with margin)`);
  if (aBal < parseEther("0.0005")) problems.push(`the agent holds ${formatEther(aBal)} ETH; it pays gas for its trades (needs about 0.0005)`);
  for (const p of problems) L(`PROBLEM: ${p}`);
  L(`plan hash: ${plan.hash}`);

  if (!execute) {
    L("");
    L("Plan only. Nothing was sent. To run:");
    L(`  ALTER_ENV=dev ALTER_PLAN_HASH=${plan.hash} pnpm --filter @alter/scripts base-smoke-run -- --execute`);
    if (problems.length) process.exitCode = 1;
    return;
  }

  // ---- execute
  assertPlanHash(process.env, plan.hash);
  if (problems.length) throw new Error(`refusing to execute: ${problems.join("; ")}`);
  const deployerKey = need("DEPLOYER_KEY") as Hex;
  const moverKey = need("MARKET_MOVER_KEY") as Hex;
  const deployer = privateKeyToAccount(deployerKey);
  const mover = privateKeyToAccount(moverKey);
  if (deployer.address.toLowerCase() !== deployerAddr.toLowerCase() || mover.address.toLowerCase() !== moverAddr.toLowerCase()) throw new Error("a key does not match its address in .env.base");

  // The key is generated in memory and handed only to the logger's secret list, so every printed line and written file is checked against it.
  const owner = createThrowawayOwner({
    env: process.env,
    generateKey: () => {
      const key = generatePrivateKey();
      logger.addSecret(key);
      return key;
    },
  });
  const run = new SmokeRun({ apiUrl, logger, pub, deployer, mover, owner, tokens, deployed, router, weth, agent: agentAddr, plan, sweep: !noSweep, gasPrice, balancesBefore: { deployer: dBal, mover: mBal, agent: aBal } });
  await run.execute();
}

// ------------------------------------------------------------------------------------------------ the run
type Account = ReturnType<typeof privateKeyToAccount>;
interface RunInit {
  apiUrl: string;
  logger: Logger;
  pub: ReturnType<typeof publicClient>;
  deployer: Account;
  mover: Account;
  owner: { account: Account; address: Address };
  tokens: { habit: TokenRef; over: TokenRef; decline: TokenRef };
  deployed: Deployed;
  router: Address;
  weth: Address;
  agent: Address;
  plan: ReturnType<typeof buildRunPlan>;
  sweep: boolean;
  gasPrice: bigint;
  balancesBefore: { deployer: bigint; mover: bigint; agent: bigint };
}

class SmokeRun {
  private readonly L: (l: string) => void;
  private readonly results: StepRes[] = [];
  private current: StepRes | null = null;
  private readonly api: ApiClient;
  private readonly rpc = process.env.BASE_RPC_URL || undefined;
  private vault!: Address;
  private deployTx!: Hex;
  private cfg!: { agent: Address; router: Address; weth: Address };
  private habitMode: "chat" | "fallback" = "fallback";
  private habitThresholdPct: number = SCENARIO.thresholdPct;
  private readonly cards: Record<string, string> = {};
  private readonly startedAt = new Date();
  private slippageBps: number;

  constructor(private readonly i: RunInit) {
    this.L = i.logger.log;
    this.slippageBps = i.plan.charterSlippageBps;
    const proxy: Record<string, string> = process.env.PROXY_SECRET ? { "x-alter-proxy": process.env.PROXY_SECRET } : {};
    this.api = new ApiClient(i.apiUrl, fetch as unknown as FetchLike, proxy, (v) => i.logger.addSecret(v));
  }

  // wallets: the owner has a plain client (for the deploy) and one with the Builder Code suffix (for calls)
  private wallet(account: Account, suffix: boolean) {
    return createWalletClient({ account, chain: baseSepolia, transport: http(this.rpc), ...(suffix ? { dataSuffix: builderDataSuffix(process.env.BUILDER_CODE) } : {}) });
  }

  // ---- step plumbing
  private async step(name: string, fn: () => Promise<void>, opts: { fatal?: boolean } = {}): Promise<boolean> {
    const rec: StepRes = { name, status: "PASS", seconds: 0, txs: [], notes: [] };
    this.current = rec;
    const t0 = Date.now();
    this.L(`\n--- ${name}`);
    try {
      await fn();
    } catch (err) {
      rec.status = "FAIL";
      rec.error = err instanceof Error ? err.message : String(err);
    }
    rec.seconds = Math.round((Date.now() - t0) / 100) / 10;
    this.results.push(rec);
    this.current = null;
    this.L(`[${rec.status}] ${name}  (${rec.seconds}s)`);
    for (const n of rec.notes) this.L(`       ${n}`);
    for (const t of rec.txs) this.L(`       tx ${t.label}: ${t.hash}\n          ${t.url}\n          from ${t.from}, value ${t.valueEth} ETH, cost ${t.costEth} ETH, ${t.status}`);
    if (rec.status === "FAIL") {
      this.L(`       what was seen: ${rec.error}`);
      if (opts.fatal !== false) throw new StopRun(`${name} failed`);
    }
    return rec.status === "PASS";
  }
  private note(text: string) {
    this.current?.notes.push(text);
  }
  private check(ok: boolean, passText: string, failText: string): void {
    if (!ok) throw new Error(failText);
    this.note(`ok: ${passText}`);
  }
  private async txRec(label: string, from: string, hash: Hex, valueWei = 0n): Promise<{ status: string; from: string; to: string | null }> {
    const r = await this.i.pub.getTransactionReceipt({ hash });
    this.current?.txs.push({
      label,
      from,
      hash,
      url: scanUrl(hash),
      status: r.status,
      costEth: formatEther(receiptCostWei({ gasUsed: r.gasUsed, effectiveGasPrice: r.effectiveGasPrice, l1Fee: (r as unknown as { l1Fee?: bigint }).l1Fee })),
      valueEth: formatEther(valueWei),
    });
    return { status: r.status, from: r.from, to: r.to ?? null };
  }
  private async sendAndRecord(label: string, wallet: ReturnType<SmokeRun["wallet"]>, args: { to: Address; data?: Hex; value?: bigint; gas?: bigint }): Promise<Hex> {
    const hash = await wallet.sendTransaction({ to: args.to, ...(args.data ? { data: args.data } : {}), ...(args.value ? { value: args.value } : {}), ...(args.gas ? { gas: args.gas } : {}) } as never);
    const receipt = await this.i.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    await this.txRec(label, wallet.account.address, hash, args.value ?? 0n);
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    return hash;
  }

  // ---- api helpers
  private async status() {
    return this.api.get<{
      llmConfigured?: boolean;
      worker: { secondsAgo: number; configured?: boolean } | null;
      wallet: { agentActive: boolean; paused: boolean; balanceEth: number; spentToday: number; tokens: { tokenId: string; symbol: string; amount: number }[] } | null;
    }>("/status");
  }
  private async heldAmount(tokenId: string): Promise<number> {
    const s = await this.status();
    return s.wallet?.tokens.find((t) => t.tokenId.toLowerCase() === tokenId.toLowerCase())?.amount ?? 0;
  }
  private async decisions(): Promise<DecisionRow[]> {
    return (await this.api.get<{ decisions: DecisionRow[] }>("/decisions?limit=200")).decisions;
  }
  private async createCard(card: CardShape): Promise<{ id: string; status: string }> {
    const r = await this.api.post<{ card: { id: string; status: string }; calls: unknown[] }>("/cards", { ...card, confirmed: true });
    if (r.calls.length > 0 || r.card.status !== "armed") throw new Error(`the card came back ${r.card.status} with ${r.calls.length} call(s) to sign (the token should already be allowed in the vault)`);
    return r.card;
  }
  private async pauseCard(id: string): Promise<void> {
    await this.api.patch(`/cards/${id}/status`, { status: "paused" });
  }

  /** Signs the api's Call list with the browser's encodeCall and sends each from the owner. Returns the hashes. */
  private async signCalls(calls: { contractId: string; fn: string; args: (string | boolean)[]; gas: number; payableEth?: string; label: string }[], from: ReturnType<SmokeRun["wallet"]>): Promise<Hex[]> {
    const hashes: Hex[] = [];
    for (const call of calls) {
      const e = encodeApiCall(call);
      if (e.contractId.toLowerCase() !== this.vault.toLowerCase()) throw new Error(`the api asked the owner to call ${e.contractId}, not the owner's vault ${this.vault}`);
      hashes.push(await this.sendAndRecord(call.label, from, { to: this.vault, data: e.data, gas: BigInt(e.gas), ...(e.valueWei ? { value: e.valueWei } : {}) }));
    }
    return hashes;
  }

  // ---- the mover (same maths as scripts/market-mover.ts: ethInForPriceRise, quoteEthToToken, minOutForSlippage, V2 router)
  private async movePrice(label: string, token: TokenRef): Promise<void> {
    const { pub, mover } = this.i;
    const before = await getPool(token.address, pub);
    const { percent, ethIn } = moverEthIn(before.reserveEth, this.habitThresholdPct);
    const quote = await quoteEthToToken(ethIn, token.address, pub);
    const hash = await this.wallet(mover, true).writeContract({
      address: this.i.router,
      abi: routerAbi,
      functionName: "swapExactETHForTokens",
      args: [minOutForSlippage(quote, 100), [this.i.weth, token.address], mover.address, BigInt(Math.floor(Date.now() / 1000) + 300)],
      value: ethIn,
    } as never);
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    await this.txRec(label, mover.address, hash, ethIn);
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    const after = await getPool(token.address, pub);
    this.note(`${token.symbol} pool price ${before.priceEth.toFixed(8)} -> ${after.priceEth.toFixed(8)} ETH (${(((after.priceEth / before.priceEth) - 1) * 100).toFixed(2)}%, aimed at ${percent}%, mover sent ${formatEther(ethIn)} ETH)`);
  }
  private async baseWait(why: string): Promise<void> {
    this.note(`waiting ${SCENARIO.baseWaitMs / 1000}s so the worker records price points before the move (${why})`);
    await sleep(SCENARIO.baseWaitMs);
    const s = await this.status();
    this.check(!!s.worker && s.worker.secondsAgo < 30, `worker heartbeat ${s.worker?.secondsAgo}s ago`, `the worker is not ticking (heartbeat ${s.worker ? `${s.worker.secondsAgo}s ago` : "never"}); start it and rerun`);
  }

  /** Waits for the agent's trade of a card and checks it on chain: success, from the agent, to the vault. */
  private async expectAgentBuy(cardId: string, token: TokenRef, sizeEth: string): Promise<DecisionRow> {
    const d = await pollUntil(
      `an allowed decision with a transaction for card ${cardRef(cardId)}`,
      async () => {
        const rows = await this.decisions();
        const mine = rows.filter((r) => r.card.id === cardId && r.event === "evaluated");
        const hit = mine.find((r) => r.verdict === "allow" && r.txId);
        if (hit?.txStatus === "reverted") throw new Error(`the agent's trade reverted on chain: ${hit.txId} (${hit.explanation})`);
        if (hit) return { done: true, value: hit }; // success, or UNKNOWN (the receipt is checked on chain below)
        return { done: false, seen: mine.length ? mine.map((r) => `${r.verdict}${r.failedCheck ? `(${r.failedCheck})` : ""}: ${r.explanation}`).join(" | ") : "no decision yet" };
      },
    );
    const hash = d.txId as Hex;
    const r = await this.txRec(`agent buy ${token.symbol}`, this.i.agent, hash, parseEther(sizeEth));
    this.check(r.status === "success", "receipt status success", `receipt status ${r.status}`);
    this.check(r.from.toLowerCase() === this.i.agent.toLowerCase(), "sent by the agent key", `sent by ${r.from}, not the agent`);
    this.check((r.to ?? "").toLowerCase() === this.vault.toLowerCase(), "sent to the owner's vault", `sent to ${r.to}, not the vault`);
    this.check(Number(d.intent.amountIn) === Number(sizeEth), `amount ${d.intent.amountIn} ETH`, `the intent was for ${d.intent.amountIn} ETH, expected ${sizeEth}`);
    await pollUntil(`the vault to hold ${token.symbol}`, async () => ((await this.heldAmount(token.address)) > 0 ? { done: true, value: true } : { done: false, seen: "balance 0" }), { timeoutMs: 30_000 });
    this.note(`vault now holds ${await this.heldAmount(token.address)} ${token.symbol}`);
    return d;
  }

  // ---------------------------------------------------------------------------------------- scenario
  async execute(): Promise<void> {
    const { pub, deployer, owner, tokens, deployed } = this.i;
    const L = this.L;
    let failed: unknown = null;
    try {
      await this.step("0. preflight: api reachable, deploy-config matches this stack", async () => {
        const cfg = await this.api.get<{ chainId: number; agent: Address; router: Address; weth: Address }>("/vault/deploy-config");
        this.check(cfg.chainId === 84532, "deploy-config chain 84532", `the api says chain ${cfg.chainId}`);
        this.check(cfg.agent.toLowerCase() === this.i.agent.toLowerCase(), "api agent = AGENT_ADDRESS of .env.base", `the api's agent is ${cfg.agent}, not ${this.i.agent}: start the stack with --env-file .env --env-file .env.base`);
        this.check(cfg.router.toLowerCase() === this.i.router.toLowerCase() && cfg.weth.toLowerCase() === this.i.weth.toLowerCase(), "router and WETH match", "the api's router/WETH differ from the ones this run uses");
        this.cfg = cfg;
      });

      await this.step("1. fund the throwaway owner (deployer sends ETH)", async () => {
        const hash = await fundOwner(this.wallet(deployer, false) as unknown as SmokeWallet, pub, owner.address, SMOKE_OWNER_FUND);
        await this.txRec("deployer -> owner", deployer.address, hash, SMOKE_OWNER_FUND);
        this.note(`owner ${owner.address} (throwaway, in memory only)`);
      });

      await this.step("2. owner deploys its own vault (buildVaultDeployTx), allows the 3 test tokens, deposits", async () => {
        const ownerWallet = this.wallet(owner.account, false);
        const pending: { label: string; hash: Hex; r: { gasUsed?: bigint; effectiveGasPrice?: bigint; status: string } }[] = [];
        const out = await setupOwnerVault(
          ownerWallet as unknown as SmokeWallet,
          pub as never,
          { owner: owner.address, agent: this.cfg.agent, router: this.cfg.router, weth: this.cfg.weth, tokens: [tokens.habit, tokens.over, tokens.decline].map((t) => t.address), onTx: (label, hash, r) => void pending.push({ label, hash, r }) },
          process.env,
        );
        for (const p of pending) await this.txRec(p.label, owner.address, p.hash, p.label === "deposit" ? SMOKE_DEPOSIT : 0n);
        this.vault = out.vault.toLowerCase() as Address;
        this.deployTx = out.deployTx;
        this.note(`vault ${this.vault}  limits per-trade ${formatEther(SMOKE_PER_TRADE_LIMIT)} ETH, daily cap ${formatEther(SMOKE_DAILY_CAP)} ETH`);
      });

      await this.step("3. sign in (EIP-191) and register the vault with the api", async () => {
        const accountId = owner.address.toLowerCase();
        const { nonce, message } = await this.api.post<{ nonce: string; message: string }>("/auth/nonce", { accountId });
        this.check(isSignInMessageFor(message, accountId, nonce), "the sign-in text is the expected one for this account and nonce", "the api asked to sign an unexpected message; not signing it");
        const signature = await owner.account.signMessage({ message });
        await this.api.post("/auth/verify", { accountId, nonce, signature });
        const me = await this.api.get<{ accountId: string }>("/me");
        this.check(me.accountId.toLowerCase() === accountId, "GET /me returns the owner (session cookie works)", `GET /me returned ${me.accountId}`);
        const reg = await this.api.request<{ vault: { address: string } }>("POST", "/vault/register", { vaultAddress: this.vault, txHash: this.deployTx });
        this.check(reg.status === 201 && reg.data.vault.address.toLowerCase() === this.vault, "POST /vault/register 201, verified on chain by the api", `register answered ${reg.status} ${toJson(reg.data)}`);
      });

      await this.step("4. set limits (Charter: per-trade, daily cap, slippage, allowed tokens)", async () => {
        const reserve = Math.min(...[tokens.habit, tokens.over, tokens.decline].map((t) => Number(t.reserveEthWei)));
        this.slippageBps = charterSlippageBps(BigInt(Math.floor(reserve)));
        const charter = {
          allowedTokens: [tokens.habit, tokens.over, tokens.decline].map((t) => t.address).sort(),
          bannedTokens: [] as string[],
          maxTradeAmount: Number(formatEther(SMOKE_PER_TRADE_LIMIT)),
          dailyCapAmount: Number(formatEther(SMOKE_DAILY_CAP)),
          maxSlippageBps: this.slippageBps,
          statement: "Smoke test (step 7): up to 0.0002 ETH per trade and 0.002 ETH per day, three test tokens.",
        };
        const prep = await this.api.post<{ calls: Parameters<SmokeRun["signCalls"]>[0] }>("/charter/prepare", charter);
        const txIds = await this.signCalls(prep.calls, this.wallet(owner.account, true));
        this.note(prep.calls.length ? `signed ${prep.calls.length} vault call(s) the Charter needed` : "the vault already matched: no vault transaction needed");
        const saved = await this.api.post<{ charter: { maxTradeAmount: number; dailyCapAmount: number; maxSlippageBps: number } }>("/charter", { ...charter, txIds });
        this.check(saved.charter.maxSlippageBps === this.slippageBps && saved.charter.dailyCapAmount === charter.dailyCapAmount, `Charter saved: per-trade ${saved.charter.maxTradeAmount}, daily ${saved.charter.dailyCapAmount} ETH, slippage ${saved.charter.maxSlippageBps} bps`, `Charter came back as ${toJson(saved)}`);
        const st = await this.status();
        this.check(st.wallet?.agentActive === true, "status: agent active", "status says the agent is not active before the test even began");
        this.check(!!st.worker && st.worker.secondsAgo < 30 && st.worker.configured !== false, `worker heartbeat ${st.worker?.secondsAgo}s ago, configured`, `the worker is not running or not configured (${toJson(st.worker)}): the run needs the worker`);
        this.note(`status.llmConfigured = ${st.llmConfigured}`);
      });

      await this.step("5. teach one habit in the chat; confirm and arm it", async () => {
        const t = tokens.habit;
        const sentence = `Add a card: buy ${SCENARIO.inLimitEth} ETH of ${t.symbol} (${t.address}) when its price rises ${SCENARIO.thresholdPct}% within ${SCENARIO.windowMin} minutes, and wait at least ${SCENARIO.minWaitMin} minutes between buys.`;
        let card: CardShape | null = null;
        let why = "";
        try {
          const outcome = readChatCard(await this.api.chat([{ role: "user", content: sentence }]));
          this.note(`chat answered: "${outcome.assistantText.slice(0, 160)}"`);
          if (outcome.card) {
            const problems = checkChatCard(outcome.card, t.address);
            if (problems.length === 0) card = outcome.card;
            else why = `the chat's card does not fit the scenario: ${problems.join("; ")} (card: ${toJson(outcome.card)})`;
          } else why = outcome.why ?? "no card";
        } catch (err) {
          why = `chat unavailable: ${err instanceof Error ? err.message : String(err)}`;
        }
        if (card) {
          this.habitMode = "chat";
          this.note(`CHAT-TAUGHT: the model prepared the card: ${toJson(card)}`);
        } else {
          this.habitMode = "fallback";
          const loud = `!!! CHAT-TAUGHT PART NOT EXERCISED: ${why}. Falling back to POST /cards with the same numbers. !!!`;
          this.L(loud);
          this.note(loud);
          card = habitCardInput(t.address, SCENARIO.inLimitEth, `Smoke test habit (fallback, NOT chat-taught): ${sentence}`);
        }
        this.habitThresholdPct = card.conditions.priceChangePct;
        const created = await this.createCard(card);
        this.cards.A = created.id;
        this.note(`card ${cardRef(created.id)} armed (${this.habitMode}): +${card.conditions.priceChangePct}% within ${card.conditions.windowMin} min, buy ${card.action.sizeAmount} ETH of ${t.symbol}, wait ${card.conditions.minMinutesSinceLastTrade} min`);
      });

      await this.step("6. move the pool price; the in-limit buy executes", async () => {
        await this.baseWait(tokens.habit.symbol);
        await this.movePrice(`mover buys ${tokens.habit.symbol}`, tokens.habit);
        const d = await this.expectAgentBuy(this.cards.A!, tokens.habit, SCENARIO.inLimitEth);
        this.note(`decision: ${d.verdict}; ${d.explanation}`);
        await this.pauseCard(this.cards.A!);
      });

      let askB!: ApprovalRow;
      let askC!: ApprovalRow;
      await this.step("7. over-limit requests are created (two cards, 0.0004 ETH each, over the 0.0002 per-trade limit)", async () => {
        const mk = (t: TokenRef, what: string): CardShape => ({
          sourceText: `Smoke test over-limit card (${what}): buy ${SCENARIO.overLimitEth} ETH of ${t.symbol} on a ${SCENARIO.thresholdPct}% rise`,
          conditions: { priceChangePct: SCENARIO.thresholdPct, windowMin: SCENARIO.windowMin, minMinutesSinceLastTrade: SCENARIO.minWaitMin, maxExposurePct: SCENARIO.maxExposurePct },
          action: { tokenOut: t.address, sizeAmount: Number(SCENARIO.overLimitEth) },
        });
        this.cards.B = (await this.createCard(mk(tokens.over, "to approve"))).id;
        this.cards.C = (await this.createCard(mk(tokens.decline, "to decline"))).id;
        this.note(`cards B ${cardRef(this.cards.B)} (${tokens.over.symbol}) and C ${cardRef(this.cards.C)} (${tokens.decline.symbol}) armed`);
        await this.baseWait("both tokens");
        await this.movePrice(`mover buys ${tokens.over.symbol}`, tokens.over);
        await this.movePrice(`mover buys ${tokens.decline.symbol}`, tokens.decline);
        const asks = await pollUntil("two pending approvals (cards B and C)", async () => {
          const rows = (await this.api.get<{ approvals: ApprovalRow[] }>("/approvals?status=pending")).approvals;
          const b = rows.find((r) => r.card.id === this.cards.B);
          const c = rows.find((r) => r.card.id === this.cards.C);
          return b && c ? { done: true as const, value: { b, c } } : { done: false as const, seen: `${rows.length} pending (B ${b ? "yes" : "no"}, C ${c ? "yes" : "no"})` };
        });
        askB = asks.b;
        askC = asks.c;
        const rows = await this.decisions();
        for (const [k, id] of [["B", this.cards.B], ["C", this.cards.C]] as const) {
          const d = findDecision(rows, id!, (x) => x.verdict === "ask");
          this.check(!!d && d.failedCheck === "per_trade_limit" && d.txId === null, `card ${k}: verdict ask on per_trade_limit, no tx sent by the agent`, `card ${k} decision was ${d ? `${d.verdict}/${d.failedCheck}/${d.txId}` : "missing"}`);
        }
        this.note(`approval B ${askB.id}: ${askB.call?.label}`);
        this.note(`approval C ${askC.id}: ${askC.call?.label}`);
      });

      await this.step("8. the over-limit request is approved through ownerSwap", async () => {
        const call = askB.call;
        this.check(!!call && call.fn === "ownerSwap", "GET /approvals gave an ownerSwap call", `the approval has call ${toJson(call)}`);
        const [hash] = await this.signCalls([call!], this.wallet(owner.account, true));
        const r = await this.api.post<{ approval: { status: string; txId: string | null } }>(`/approvals/${askB.id}`, { approved: true, txId: hash, note: "smoke test: approve" });
        this.check(r.approval.status === "approved" && r.approval.txId === hash, "api recorded the approval with this tx (checked on chain by the api)", `approval came back ${toJson(r.approval)}`);
        await pollUntil(`the vault to hold ${tokens.over.symbol}`, async () => ((await this.heldAmount(tokens.over.address)) > 0 ? { done: true, value: true } : { done: false, seen: "balance 0" }), { timeoutMs: 30_000 });
        this.note(`vault holds ${await this.heldAmount(tokens.over.address)} ${tokens.over.symbol} after the approved ownerSwap`);
        await this.pauseCard(this.cards.B!);
      });

      await this.step("9. a second request is declined", async () => {
        const before = await this.heldAmount(tokens.decline.address);
        const r = await this.api.post<{ approval: { status: string; txId: string | null } }>(`/approvals/${askC.id}`, { approved: false, note: "smoke test: decline" });
        this.check(r.approval.status === "rejected" && r.approval.txId === null, "api recorded the decline, no transaction", `approval came back ${toJson(r.approval)}`);
        await sleep(6000); // two worker ticks: a declined ask must not turn into a trade
        const after = await this.heldAmount(tokens.decline.address);
        this.check(after === before, `vault holdings of ${tokens.decline.symbol} unchanged (${after})`, `the vault's ${tokens.decline.symbol} went ${before} -> ${after} after a decline`);
        await this.pauseCard(this.cards.C!);
      });

      let heldBeforeRevoke = 0;
      await this.step("10. revoke the agent; status shows the agent stopped", async () => {
        heldBeforeRevoke = await this.heldAmount(tokens.decline.address);
        const rev = await this.api.post<{ calls: Parameters<SmokeRun["signCalls"]>[0] }>("/wallet/agent/revoke", { confirm: "revoke" });
        const txIds = await this.signCalls(rev.calls, this.wallet(owner.account, true));
        await this.api.post("/wallet/agent/confirm", { txIds, agent: ZERO });
        const onChain = (await pub.readContract({ address: this.vault, abi: walletAbi, functionName: "agent" })) as Address;
        this.check(onChain.toLowerCase() === ZERO, "vault.agent() is the zero address on chain", `vault.agent() is ${onChain}`);
        const st = await pollUntil("status.wallet.agentActive = false", async () => {
          const s = await this.status();
          return s.wallet?.agentActive === false ? { done: true as const, value: s } : { done: false as const, seen: `agentActive ${s.wallet?.agentActive}` };
        }, { timeoutMs: 20_000 });
        this.note(`GET /status: wallet.agentActive = ${st.wallet?.agentActive} (the dashboard shows this as "Agent · key revoked"; the exact words "Agent stopped" are not in the app)`);
      });

      await this.step("11. with the agent revoked, the habit fires and the agent does NOT trade", async () => {
        // tTSLA, not tNVDA: the owner-approved trade on tNVDA is logged as a traded decision, which puts tNVDA in the worker's 5-minute trade gap.
        const t = tokens.decline;
        const size = SCENARIO.inLimitEth;
        const card: CardShape = {
          sourceText: `Smoke test revoke-check card: buy ${size} ETH of ${t.symbol} on a ${SCENARIO.thresholdPct}% rise`,
          conditions: { priceChangePct: SCENARIO.thresholdPct, windowMin: SCENARIO.windowMin, minMinutesSinceLastTrade: SCENARIO.minWaitMin, maxExposurePct: SCENARIO.maxExposurePct },
          action: { tokenOut: t.address, sizeAmount: Number(size) },
        };
        this.cards.D = (await this.createCard(card)).id;
        await this.baseWait(t.symbol);
        await this.movePrice(`mover buys ${t.symbol} (revoked agent)`, t);
        const d = await pollUntil("a decision for the revoke-check card", async () => {
          const mine = (await this.decisions()).filter((r) => r.card.id === this.cards.D && r.event === "evaluated");
          return mine[0] ? { done: true as const, value: mine[0] } : { done: false as const, seen: "no decision yet" };
        });
        this.check(d.verdict === "refuse" && d.failedCheck === "paused" && d.txId === null, `decision: refused on the paused/revoked check, no tx. ${d.explanation}`, `decision was ${d.verdict}/${d.failedCheck}/tx ${d.txId}: ${d.explanation}`);
        await sleep(6000);
        const after = await this.heldAmount(t.address);
        this.check(after === heldBeforeRevoke, `vault's ${t.symbol} unchanged (${after})`, `vault's ${t.symbol} went ${heldBeforeRevoke} -> ${after} while the agent was revoked`);
        await this.pauseCard(this.cards.D!);
      });

      await this.step("12. restore the agent; it trades again", async () => {
        const res = await this.api.post<{ calls: Parameters<SmokeRun["signCalls"]>[0] }>("/wallet/agent", { agent: this.cfg.agent, confirm: true });
        const txIds = await this.signCalls(res.calls, this.wallet(owner.account, true));
        await this.api.post("/wallet/agent/confirm", { txIds, agent: this.cfg.agent });
        const onChain = (await pub.readContract({ address: this.vault, abi: walletAbi, functionName: "agent" })) as Address;
        this.check(onChain.toLowerCase() === this.cfg.agent.toLowerCase(), "vault.agent() is the worker's agent again", `vault.agent() is ${onChain}`);
        await pollUntil("status.wallet.agentActive = true", async () => ((await this.status()).wallet?.agentActive === true ? { done: true, value: true } : { done: false, seen: "still inactive" }), { timeoutMs: 20_000 });
        const t = tokens.decline;
        const card: CardShape = {
          sourceText: `Smoke test restore-check card: buy ${SCENARIO.inLimitEth} ETH of ${t.symbol} on a ${SCENARIO.thresholdPct}% rise`,
          conditions: { priceChangePct: SCENARIO.thresholdPct, windowMin: SCENARIO.windowMin, minMinutesSinceLastTrade: SCENARIO.minWaitMin, maxExposurePct: SCENARIO.maxExposurePct },
          action: { tokenOut: t.address, sizeAmount: Number(SCENARIO.inLimitEth) },
        };
        this.cards.F = (await this.createCard(card)).id;
        await this.baseWait(t.symbol);
        await this.movePrice(`mover buys ${t.symbol} (restored agent)`, t);
        const d = await this.expectAgentBuy(this.cards.F!, t, SCENARIO.inLimitEth);
        this.note(`decision: ${d.verdict}; ${d.explanation}`);
        await this.pauseCard(this.cards.F!);
      });
    } catch (err) {
      failed = err;
      if (!(err instanceof StopRun)) {
        L(`UNEXPECTED ERROR: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // cleanup: also after a failure, so the throwaway's ETH is not stranded. Never fatal.
    if (this.i.sweep) {
      await this.step("13. cleanup: withdraw the vault's ETH and send the owner's leftover back to the deployer", async () => {
        const ownerW = this.wallet(owner.account, true);
        const vaultBal = this.vault ? await pub.getBalance({ address: this.vault }) : 0n;
        if (this.vault && vaultBal > 0n) {
          const data = encodeFunctionData({ abi: walletAbi, functionName: "withdraw", args: [vaultBal] });
          await this.sendAndRecord("vault.withdraw (all ETH)", ownerW, { to: this.vault, data, gas: 100_000n });
        }
        const bal = await pub.getBalance({ address: owner.address });
        const send = bal - SCENARIO.sweepReserveWei;
        if (send > 0n) await this.sendAndRecord("owner -> deployer (sweep)", ownerW, { to: deployer.address, value: send });
        this.note(`swept about ${formatEther(send > 0n ? send : 0n)} ETH back; ${formatEther(SCENARIO.sweepReserveWei)} ETH reserve stays with the discarded owner`);
      }, { fatal: false });
    }

    await this.finish(failed);
    if (failed) process.exitCode = 1;
  }

  private async finish(failed: unknown): Promise<void> {
    const { pub, deployer, mover } = this.i;
    const [d, m, a] = await Promise.all([pub.getBalance({ address: deployer.address }), pub.getBalance({ address: mover.address }), pub.getBalance({ address: this.i.agent })]);
    const delta = (after: bigint, before: bigint) => `${formatEther(before)} -> ${formatEther(after)} (${after >= before ? "+" : "-"}${formatEther(after >= before ? after - before : before - after)})`;
    const passed = !failed && this.results.every((r) => r.status === "PASS");
    this.L("\n=== SUMMARY");
    for (const r of this.results) this.L(`  ${r.status}  ${r.name}`);
    this.L(`  chat-taught habit: ${this.habitMode === "chat" ? "yes, the model prepared the card" : "NO, FALLBACK to POST /cards (the chat part was not exercised)"}`);
    this.L(`  deployer ${delta(d, this.i.balancesBefore.deployer)} ETH   mover ${delta(m, this.i.balancesBefore.mover)}   agent ${delta(a, this.i.balancesBefore.agent)}`);
    this.L(`  overall: ${passed ? "PASS" : "FAIL"}`);

    const result = {
      step: 7,
      mode: "execute",
      overall: passed ? "PASS" : "FAIL",
      startedAt: this.startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      chainId: 84532,
      apiUrl: this.i.apiUrl,
      planHash: this.i.plan.hash,
      habitMode: this.habitMode,
      owner: this.i.owner.address,
      vault: this.vault ?? null,
      cards: this.cards,
      charterSlippageBps: this.slippageBps,
      balancesEth: { deployer: { before: formatEther(this.i.balancesBefore.deployer), after: formatEther(d) }, mover: { before: formatEther(this.i.balancesBefore.mover), after: formatEther(m) }, agent: { before: formatEther(this.i.balancesBefore.agent), after: formatEther(a) } },
      steps: this.results,
    };
    // Everything written goes through the secret guard first.
    const json = this.i.logger.guard(toJson(result));
    writeFileSync(SMOKE_RUN_JSON, json + "\n");
    const md = [
      "",
      `## Step 7 smoke run (${result.finishedAt}) - ${result.overall}`,
      "",
      `Plan hash \`${result.planHash}\`, api ${result.apiUrl}, vault \`${result.vault}\`, throwaway owner \`${result.owner}\` (key never stored). Chat-taught habit: ${this.habitMode === "chat" ? "yes" : "**NO (fallback to POST /cards)**"}. Machine-readable: \`docs/base/smoke-run.json\`.`,
      "",
      "| step | result | transactions (ETH cost) |",
      "|---|---|---|",
      ...this.results.map((r) => `| ${r.name} | ${r.status}${r.error ? ` (${r.error.replace(/\|/g, "/").slice(0, 200)})` : ""} | ${r.txs.map((t) => `[${t.label}](${t.url}) \`${t.hash.slice(0, 10)}…\` ${t.costEth}`).join("<br>") || "none"} |`),
      "",
      `Balances (ETH): deployer ${delta(d, this.i.balancesBefore.deployer)}; market mover ${delta(m, this.i.balancesBefore.mover)}; agent ${delta(a, this.i.balancesBefore.agent)}. Costs are L2 gas plus the L1 data fee where the node reports it.`,
      "",
    ].join("\n");
    appendFileSync(NIGHT_LOG, this.i.logger.guard(md));
    this.L("wrote docs/base/smoke-run.json and appended to docs/base/night-log.md");
  }
}

export { StopRun };

// run only when executed directly, so tests can import this module
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`base-smoke-run: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

