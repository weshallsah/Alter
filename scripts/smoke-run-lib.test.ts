import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parseEther, type Address, type Hex } from "viem";
import { createThrowawayOwner, describeSmokePlan, planSmokeOwner, type SmokeStep } from "./base-smoke-owner.js";
import type { PlanClient } from "./deploy-plan.js";
import {
  ApiClient,
  ApiError,
  assertPlanHash,
  assertRunGuards,
  buildRunPlan,
  charterSlippageBps,
  checkChatCard,
  createLogger,
  describeRunPlan,
  encodeApiCall,
  estimateBuySlippageBps,
  findDecision,
  habitCardInput,
  moveForThresholdPct,
  moverEthIn,
  OWNER_PLACEHOLDER,
  parseSse,
  pollUntil,
  PollTimeout,
  readChatCard,
  receiptCostWei,
  SCENARIO,
  SecretLeakError,
  toJson,
  type CardShape,
  type DecisionRow,
  type FetchLike,
  type PlanInput,
} from "./smoke-run-lib.js";

const KNOWN_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const dev = { ALTER_ENV: "dev" };
const POOL = parseEther("0.01");

const ownerSteps = (): SmokeStep[] => [
  { n: 1, from: "deployer", what: `transfer 0.008 ETH to the throwaway owner ${OWNER_PLACEHOLDER}`, valueWei: parseEther("0.008"), gas: 21_000n, gasBasis: "typical" },
  { n: 2, from: "owner", what: "deploy own AlterVault", valueWei: 0n, gas: 1_000_000n, gasBasis: "typical" },
  { n: 3, from: "owner", what: "vault.setTokenAllowed(token 1, true)", valueWei: 0n, gas: 60_000n, gasBasis: "typical" },
  { n: 4, from: "owner", what: "vault.setTokenAllowed(token 2, true)", valueWei: 0n, gas: 60_000n, gasBasis: "typical" },
  { n: 5, from: "owner", what: "vault.setTokenAllowed(token 3, true)", valueWei: 0n, gas: 60_000n, gasBasis: "typical" },
  { n: 6, from: "owner", what: "vault.deposit() 0.005 ETH", valueWei: parseEther("0.005"), gas: 50_000n, gasBasis: "typical" },
];
const planInput = (over: Partial<PlanInput> = {}): PlanInput => ({
  addresses: { deployer: addr(1), mover: addr(2), agent: addr(3), router: addr(4), weth: addr(5) },
  tokens: {
    habit: { symbol: "tAAPL", address: addr(11), reserveEthWei: POOL },
    over: { symbol: "tNVDA", address: addr(12), reserveEthWei: POOL },
    decline: { symbol: "tTSLA", address: addr(13), reserveEthWei: POOL },
  },
  gasPrice: 6_000_000n,
  ownerSteps: ownerSteps(),
  apiUrl: "http://127.0.0.1:3001",
  ...over,
});

// ---------------------------------------------------------------- sizing
test("slippage estimate: 0.0001 ETH in a 0.01 ETH pool is above the default 100 bps, 0.0004 is about 4%", () => {
  const small = estimateBuySlippageBps(POOL, parseEther("0.0001"));
  const big = estimateBuySlippageBps(POOL, parseEther("0.0004"));
  assert.ok(small > 100 && small < 160, String(small)); // why the Charter default would refuse even the in-limit buy
  assert.ok(big > 380 && big < 480, String(big));
  assert.equal(estimateBuySlippageBps(0n, 1n), 0);
});

test("charter slippage covers the biggest buy with a buffer, rounded to 100 bps, capped", () => {
  const bps = charterSlippageBps(POOL);
  assert.equal(bps % 100, 0);
  assert.ok(bps >= estimateBuySlippageBps(POOL, parseEther("0.0004")) + SCENARIO.slippageBufferBps);
  assert.ok(bps <= 2000);
  assert.equal(charterSlippageBps(parseEther("1000")), 300); // floor
  assert.equal(charterSlippageBps(1n), 2000); // cap
});

test("mover move clears the card threshold and stays small", () => {
  assert.equal(moveForThresholdPct(2), 3.5);
  assert.ok(moveForThresholdPct(1) > 1);
  assert.throws(() => moveForThresholdPct(-2), /rise/);
  assert.throws(() => moveForThresholdPct(0), /rise/);
  const { percent, ethIn } = moverEthIn(POOL, 2);
  assert.equal(percent, 3.5);
  assert.ok(ethIn > parseEther("0.00015") && ethIn < parseEther("0.0002"), String(ethIn));
});

// ---------------------------------------------------------------- guards
test("guards: wrong chain, production, missing ALTER_ENV all refuse; dev passes", () => {
  assert.throws(() => assertRunGuards({ chainId: 1, env: dev }), /not 84532/);
  assert.throws(() => assertRunGuards({ chainId: 84532, env: { ALTER_ENV: "production" } }), /production/);
  assert.throws(() => assertRunGuards({ chainId: 84532, env: { NODE_ENV: "production", ALTER_ENV: "dev" } }), /production/);
  assert.throws(() => assertRunGuards({ chainId: 84532, env: {} }), /ALTER_ENV=dev/);
  assert.doesNotThrow(() => assertRunGuards({ chainId: 84532, env: dev }));
});

test("--execute needs the exact plan hash", () => {
  assert.throws(() => assertPlanHash({}, "abc"), /does not match/);
  assert.throws(() => assertPlanHash({ ALTER_PLAN_HASH: "nope" }, "abc"), /does not match/);
  assert.doesNotThrow(() => assertPlanHash({ ALTER_PLAN_HASH: "abc" }, "abc"));
});

// ---------------------------------------------------------------- plan
test("the plan lists every phase, 5 mover buys, the agent's two buys, and stays inside the deployer's ~0.019 ETH", () => {
  const plan = buildRunPlan(planInput());
  assert.deepEqual([...new Set(plan.steps.map((s) => s.phase))], ["0 setup", "1 habit", "2 over-limit", "3 revoke", "4 restore", "5 cleanup"]);
  assert.equal(plan.steps.filter((s) => s.actor === "mover").length, 5);
  assert.equal(plan.steps.filter((s) => s.kind === "worker-tx").length, 2);
  assert.ok(plan.steps.some((s) => /setAgent\(0x0\)/.test(s.what)) && plan.steps.some((s) => /setAgent\(agent\)/.test(s.what)));
  assert.ok(plan.steps.some((s) => /ownerSwap/.test(s.what) && s.actor === "owner"));
  assert.ok(plan.steps.map((s) => s.n).every((n, i) => n === i + 1));
  assert.equal(plan.budget.deployerOutWei, parseEther("0.008"));
  assert.ok(plan.budget.deployerNeedsWei < parseEther("0.0085"));
  assert.ok(plan.budget.deployerNeedsWei < parseEther("0.019"));
  assert.ok(plan.budget.deployerNetWei < plan.budget.deployerNeedsWei);
  assert.ok(plan.budget.moverSpendWei > 0n && plan.budget.moverSpendWei < parseEther("0.002"));
  assert.equal(plan.budget.vaultSpendWei, parseEther("0.0006"));
  assert.ok(plan.charterSlippageBps >= 600);
});

test("no sweep removes the cleanup phase and the sweep-back", () => {
  const plan = buildRunPlan(planInput({ sweep: false }));
  assert.ok(!plan.steps.some((s) => s.phase === "5 cleanup"));
  assert.equal(plan.budget.sweepBackEstWei, 0n);
  assert.equal(plan.budget.deployerNetWei, plan.budget.deployerNeedsWei);
});

test("plan hash: stable across gas price and live pool sizing, changes with addresses, tokens, api url and sweep", () => {
  const base = buildRunPlan(planInput()).hash;
  assert.match(base, /^[0-9a-f]{16}$/);
  assert.equal(buildRunPlan(planInput()).hash, base);
  assert.equal(buildRunPlan(planInput({ gasPrice: 99_000_000n })).hash, base);
  const bigger = planInput();
  bigger.tokens.over.reserveEthWei = parseEther("0.0105");
  assert.equal(buildRunPlan(bigger).hash, base);
  assert.notEqual(buildRunPlan(planInput({ apiUrl: "http://127.0.0.1:9999" })).hash, base);
  assert.notEqual(buildRunPlan(planInput({ sweep: false })).hash, base);
  const other = planInput();
  other.addresses.agent = addr(99);
  assert.notEqual(buildRunPlan(other).hash, base);
  const swapped = planInput();
  swapped.tokens.habit.address = addr(77);
  assert.notEqual(buildRunPlan(swapped).hash, base);
});

test("plan text shows each tx with ETH and gas, the budget, and no owner address or key-shaped string", () => {
  const plan = buildRunPlan(planInput());
  const text = describeRunPlan(plan, 6_000_000n);
  assert.match(text, /\[owner tx\] deploy own AlterVault/);
  assert.match(text, /moves 0\.008 ETH, gas 21000/);
  assert.match(text, /ETH BUDGET/);
  assert.match(text, /deployer must hold/);
  assert.match(text, new RegExp(OWNER_PLACEHOLDER));
  assert.ok(!/0x[0-9a-fA-F]{64}/.test(text));
});

// ---------------------------------------------------------------- the owner key never appears
test("an injected known owner key never appears in the plan, the logger output, the result JSON or the night-log text", async () => {
  const printed: string[] = [];
  const logger = createLogger((l) => printed.push(l), []);
  const owner = createThrowawayOwner({
    env: dev,
    generateKey: () => {
      logger.addSecret(KNOWN_KEY);
      return KNOWN_KEY;
    },
  });
  const client: PlanClient = { getChainId: async () => 84532, getGasPrice: async () => 1_000_000n, readContract: async () => addr(1), estimateGas: async () => 900_000n };
  const ownerPlan = await planSmokeOwner(client, { deployer: addr(2), owner: owner.address, agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(11), addr(12), addr(13)] }, dev);
  const plan = buildRunPlan(planInput({ ownerSteps: ownerPlan.steps }));
  logger.log(describeSmokePlan(ownerPlan));
  logger.log(describeRunPlan(plan, 1_000_000n));
  const result = toJson({ owner: owner.address, vault: addr(9), steps: [{ name: "x", txs: [{ hash: "0x" + "ab".repeat(32) }] }], plan: plan.hash });
  logger.log(result);
  logger.guard("night log text mentions the owner " + owner.address);
  const everything = [...printed, result].join("\n").toLowerCase();
  assert.ok(!everything.includes(KNOWN_KEY.slice(2).toLowerCase()));
  assert.ok(everything.includes(owner.address.toLowerCase())); // the public address is fine
});

test("the logger refuses to print or write a registered secret, in any spelling, and prints nothing for it", () => {
  const printed: string[] = [];
  const logger = createLogger((l) => printed.push(l), [KNOWN_KEY]);
  for (const spelling of [KNOWN_KEY, KNOWN_KEY.slice(2), KNOWN_KEY.toUpperCase().replace("0X", "0x"), `key=${KNOWN_KEY}!`]) {
    assert.throws(() => logger.log(spelling), SecretLeakError);
    assert.throws(() => logger.guard(spelling), SecretLeakError);
  }
  assert.deepEqual(printed, []);
  logger.addSecret("0x" + "cd".repeat(32)); // a session cookie value registered later
  assert.throws(() => logger.log("cookie " + "cd".repeat(32)), SecretLeakError);
  logger.log("a transaction hash 0x" + "ab".repeat(32) + " is fine");
  assert.equal(printed.length, 1);
});

// ---------------------------------------------------------------- polling
test("pollUntil returns when done, and times out with the last thing seen", async () => {
  let t = 0;
  const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  let n = 0;
  const v = await pollUntil("x", async () => (++n >= 3 ? { done: true, value: "ok" } : { done: false, seen: `try ${n}` }), { timeoutMs: 20_000, intervalMs: 1000, ...clock });
  assert.equal(v, "ok");
  assert.equal(t, 2000);
  await assert.rejects(pollUntil("a thing", async () => ({ done: false, seen: "still 2 pending" }), { timeoutMs: 5000, intervalMs: 1000, ...clock }), (e: Error) => e instanceof PollTimeout && /a thing/.test(e.message) && /still 2 pending/.test(e.message));
});

// ---------------------------------------------------------------- http client, SSE, chat card
const res = (status: number, body: unknown, cookies: string[] = []): Awaited<ReturnType<FetchLike>> => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  headers: { get: (n: string) => (n.toLowerCase() === "set-cookie" ? (cookies[0] ?? null) : null), getSetCookie: () => cookies },
});

test("ApiClient keeps the session cookie, sends it back, reports it as a secret, and raises ApiError with the server's words", async () => {
  const seen: { url: string; cookie?: string; body?: string }[] = [];
  const secrets: string[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    seen.push({ url, cookie: init?.headers?.cookie, body: init?.body });
    if (url.endsWith("/auth/verify")) return res(200, { ok: true }, ["alter_session=abc123.sig; Path=/; HttpOnly; SameSite=Lax"]);
    if (url.endsWith("/boom")) return res(409, { error: "Make your vault first." });
    return res(200, { hello: true });
  };
  const api = new ApiClient("http://x", fetchImpl, { "x-alter-proxy": "p" }, (v) => secrets.push(v));
  assert.equal(api.signedIn, false);
  await api.post("/auth/verify", { a: 1 });
  assert.ok(api.signedIn && secrets.includes("abc123.sig"));
  await api.get("/me");
  assert.equal(seen[1]!.cookie, "alter_session=abc123.sig");
  await assert.rejects(api.get("/boom"), (e: unknown) => e instanceof ApiError && e.status === 409 && /Make your vault first/.test(e.message));
});

const sse = (...events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const goodCard = (token: string): CardShape => habitCardInput(token, "0.0001", "from chat");

test("parseSse and readChatCard find the make_card block, the error event, or the questions", () => {
  const ok = parseSse(sse(["text", { delta: "Here you go." }], ["tool", { name: "block", payload: { kind: "make_card", prefill: { card: goodCard(addr(11)), sentence: "s", tokenSymbol: "tAAPL", assumptions: [] }, questions: [] } }], ["done", { stopReason: "end_turn" }]));
  const a = readChatCard(ok);
  assert.equal(a.why, null);
  assert.equal(a.card?.action.tokenOut, addr(11));
  assert.equal(a.assistantText, "Here you go.");
  assert.match(readChatCard(parseSse(sse(["error", { error: "The language model is unavailable." }]))).why ?? "", /unavailable/);
  assert.match(readChatCard(parseSse(sse(["tool", { name: "block", payload: { kind: "make_card", prefill: null, questions: ["Which token?"] } }], ["done", {}]))).why ?? "", /Which token/);
  assert.match(readChatCard(parseSse(sse(["text", { delta: "hi" }], ["done", {}]))).why ?? "", /without showing a make_card/);
  assert.match(readChatCard([]).why ?? "", /without done/);
});

test("ApiClient.chat reads the stream and surfaces a 503 as ApiError", async () => {
  const stream = sse(["tool", { name: "block", payload: { kind: "make_card", prefill: { card: goodCard(addr(11)) }, questions: [] } }], ["done", {}]);
  const ok = new ApiClient("http://x", async () => res(200, stream));
  assert.ok(readChatCard(await ok.chat([{ role: "user", content: "hi" }])).card);
  const down = new ApiClient("http://x", async () => res(503, { error: "Chat needs a model key on this server." }));
  await assert.rejects(down.chat([{ role: "user", content: "hi" }]), (e: unknown) => e instanceof ApiError && /model key/.test((e as Error).message));
});

test("checkChatCard accepts the scenario and refuses anything that would change it", () => {
  const t = addr(11);
  assert.deepEqual(checkChatCard(goodCard(t), t), []);
  const mod = (f: (c: CardShape) => void) => {
    const c = goodCard(t);
    f(c);
    return checkChatCard(c, t);
  };
  assert.match(mod((c) => (c.action.tokenOut = addr(12))).join(), /token is/);
  assert.match(mod((c) => (c.action.sizeAmount = 0.0005)).join(), /size/);
  assert.match(mod((c) => (c.action.side = "sell")).join(), /not a buy/);
  assert.match(mod((c) => (c.conditions.priceChangePct = -2)).join(), /not a rise/);
  assert.match(mod((c) => (c.conditions.windowMin = 60)).join(), /windowMin/);
  assert.match(mod((c) => (c.conditions.minMinutesSinceLastTrade = 240)).join(), /minMinutes/);
});

// ---------------------------------------------------------------- small helpers
test("findDecision picks the newest evaluated decision of the card", () => {
  const row = (id: number, card: string, extra: Partial<DecisionRow> = {}): DecisionRow => ({ id, event: "evaluated", verdict: "allow", failedCheck: null, txId: null, txStatus: null, explanation: "", intent: { amountIn: "0.0001", tokenOut: "x" }, card: { id: card }, ...extra });
  const rows = [row(1, "a"), row(5, "a", { verdict: "ask" }), row(7, "b"), row(9, "a", { event: "approved" })];
  assert.equal(findDecision(rows, "a")?.id, 5);
  assert.equal(findDecision(rows, "a", (d) => d.verdict === "allow")?.id, 1);
  assert.equal(findDecision(rows, "zzz"), undefined);
});

test("receipt cost adds the L1 fee when reported", () => {
  assert.equal(receiptCostWei({ gasUsed: 100n, effectiveGasPrice: 3n }), 300n);
  assert.equal(receiptCostWei({ gasUsed: 100n, effectiveGasPrice: 3n, l1Fee: 50n }), 350n);
  assert.equal(receiptCostWei({}), 0n);
});

// ---------------------------------------------------------------- the browser's encoder
test("encodeApiCall gives the same bytes as the web app's encodeCall", async () => {
  // Loaded by file URL at run time so tsc (which cannot compile the web app's extensionless imports) never sees it.
  const web = (await import(pathToFileURL(new URL("../apps/web/lib/wallet/encode.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href)) as { encodeCall: (c: unknown) => { contractId: string; gas: number; data: string; valueWei: bigint | null } };
  const vault = addr(0xabc);
  const calls = [
    { contractId: vault, fn: "ownerSwap", args: [addr(11), "400000000000000", "123456"], gas: 500_000, label: "approve" },
    { contractId: vault, fn: "setAgent", args: [addr(0)], gas: 100_000, label: "revoke" },
    { contractId: vault, fn: "setAgent", args: [addr(3)], gas: 100_000, label: "restore" },
    { contractId: vault, fn: "setTokenAllowed", args: [addr(11), true], gas: 100_000, label: "allow" },
    { contractId: vault, fn: "deposit", args: [], gas: 100_000, payableEth: "0.005", label: "deposit" },
  ];
  for (const c of calls) assert.deepEqual(encodeApiCall(c), web.encodeCall(c), c.fn);
  assert.throws(() => encodeApiCall({ contractId: vault, fn: "nope", args: [], gas: 1, label: "x" }), /no function/);
  assert.throws(() => encodeApiCall({ contractId: vault, fn: "setAgent", args: ["0x12"], gas: 1, label: "x" }), /address/);
});
