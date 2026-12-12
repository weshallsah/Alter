// Pure and injectable parts of the step 7 smoke run (scripts/base-smoke-run.ts): guards, price-move sizing, the plan and its hash,
// the secret-safe logger, the API client (fetch is injected), the SSE reader, the polling helper and the decision helpers.
// No file or network access of its own, so tests can mock all of it.
import { createHash } from "node:crypto";
import { encodeFunctionData, formatEther, parseEther, type AbiFunction, type Address, type Hex } from "viem";
import { ethInForPriceRise, walletAbi } from "@alter/chain";
import { assertDevEnv, SMOKE_DAILY_CAP, SMOKE_DEPOSIT, SMOKE_OWNER_FUND, SMOKE_PER_TRADE_LIMIT, type SmokeStep } from "./base-smoke-owner.js";
import { BASE_SEPOLIA_ID } from "./deploy-plan.js";

export const DEFAULT_API_URL = "http://127.0.0.1:3001";
export const ZERO = "0x0000000000000000000000000000000000000000" as Address;

/** The numbers of the scenario. Strings are ETH amounts as the API takes them. */
export const SCENARIO = {
  inLimitEth: "0.0001", // in-limit buys (per-trade limit is 0.0002)
  overLimitEth: "0.0004", // over the per-trade limit, under the daily cap (0.002)
  thresholdPct: 2, // card: rises 2%
  windowMin: 3, // within 3 minutes
  minWaitMin: 5, // the least the API allows (CARD_MIN_WAIT_MIN)
  maxExposurePct: 50, // the most the API allows (CARD_MAX_EXPOSURE_PCT)
  /** Worker ticks every WORKER_INTERVAL_MS (default 5000); this many ms lets it record at least two price points before the move. */
  baseWaitMs: 15_000,
  /** Longest one waiting step may take. */
  stepTimeoutMs: 120_000,
  pollMs: 3_000,
  /** Left behind by the final sweep so the last transfer can pay its own fee (L2 gas plus the L1 data fee). */
  sweepReserveWei: parseEther("0.0001"),
  slippageBufferBps: 200,
} as const;

// ---------------------------------------------------------------- guards
export function assertRunGuards(input: { chainId: number; env?: Record<string, string | undefined> }): void {
  if (input.chainId !== BASE_SEPOLIA_ID) throw new Error(`chain id is ${input.chainId}, not ${BASE_SEPOLIA_ID} (Base Sepolia). Refusing.`);
  assertDevEnv(input.env ?? process.env); // refuses production, and anything that is not ALTER_ENV=dev (or NODE_ENV=development)
}

/** --execute needs ALTER_PLAN_HASH to equal the hash of the plan printed by --plan. */
export function assertPlanHash(env: Record<string, string | undefined>, hash: string): void {
  if (env.ALTER_PLAN_HASH !== hash) throw new Error(`ALTER_PLAN_HASH does not match this plan (${hash}). Nothing sent.`);
}

// ---------------------------------------------------------------- sizing
/**
 * Expected slippage, in bps, of buying with `amountWei` ETH from a V2 pool holding `reserveEthWei`: the 0.3% fee plus the price impact.
 * The worker measures it the same way (spot output against the router's quote), so the Charter's maxSlippageBps must be above it.
 */
export function estimateBuySlippageBps(reserveEthWei: bigint, amountWei: bigint): number {
  const re = Number(reserveEthWei);
  const x = Number(amountWei);
  if (re <= 0 || x <= 0) return 0;
  const ratio = (0.997 * re) / (re + 0.997 * x); // quoted out / spot out
  return Math.ceil((1 - ratio) * 10_000);
}

/** The Charter's maxSlippageBps: the biggest buy of the scenario in the thinnest pool, plus a buffer, rounded up to 100 bps. Capped at 2000. */
export function charterSlippageBps(thinnestReserveWei: bigint, biggestBuyWei: bigint = parseEther(SCENARIO.overLimitEth)): number {
  const need = estimateBuySlippageBps(thinnestReserveWei, biggestBuyWei) + SCENARIO.slippageBufferBps;
  return Math.min(2000, Math.max(300, Math.ceil(need / 100) * 100));
}

/** The price rise the market mover aims for, given the card's threshold: 1.5x plus half a percent, so it clears the threshold with room. */
export function moveForThresholdPct(thresholdPct: number): number {
  if (!(thresholdPct > 0)) throw new Error("the habit must be a rise (a positive threshold)");
  return Math.round((thresholdPct * 1.5 + 0.5) * 100) / 100;
}

/** ETH the mover sends to push a pool with `reserveEthWei` up by the move for `thresholdPct`. */
export function moverEthIn(reserveEthWei: bigint, thresholdPct: number): { percent: number; ethIn: bigint } {
  const percent = moveForThresholdPct(thresholdPct);
  return { percent, ethIn: ethInForPriceRise(reserveEthWei, percent) };
}

// ---------------------------------------------------------------- the plan
export type Actor = "deployer" | "owner" | "mover" | "worker" | "api";
export interface RunStep {
  n: number;
  phase: string;
  actor: Actor;
  /** tx: sent by this script's keys; worker-tx: sent by the worker's agent key; api: an HTTP call; wait: polling. */
  kind: "tx" | "worker-tx" | "api" | "wait";
  what: string;
  /** ETH moved by the tx (0 for api and wait). */
  valueWei: bigint;
  gas: bigint;
  gasBasis: "estimated" | "typical" | "cap" | "n/a";
  /** Live figures that are not part of the plan hash (the mover's amount depends on the pool at the moment it runs). */
  live?: boolean;
}

export interface PlanInput {
  addresses: { deployer: Address; mover: Address; agent: Address; router: Address; weth: Address };
  tokens: { habit: TokenRef; over: TokenRef; decline: TokenRef };
  gasPrice: bigint;
  /** From planSmokeOwner (fund, deploy, 3x allow, deposit), with the placeholder owner address already replaced in `what`. */
  ownerSteps: SmokeStep[];
  thresholdPct?: number;
  sweep?: boolean;
  apiUrl: string;
}
export interface TokenRef {
  symbol: string;
  address: Address;
  reserveEthWei: bigint;
}

export const OWNER_PLACEHOLDER = "<throwaway owner>";
const TYPICAL = { transfer: 21_000n, moverSwap: 200_000n, ownerSwap: 500_000n, setAgent: 60_000n, withdraw: 60_000n, agentSwap: 300_000n } as const;

export interface RunPlan {
  steps: RunStep[];
  hash: string;
  charterSlippageBps: number;
  budget: {
    /** ETH the deployer sends out (the funding) plus its gas. */
    deployerOutWei: bigint;
    deployerGasWei: bigint;
    ownerGasWei: bigint;
    moverSpendWei: bigint;
    moverGasWei: bigint;
    vaultSpendWei: bigint;
    /** Best case back to the deployer by the sweep (vault balance after trades plus the owner's leftover, less a reserve). */
    sweepBackEstWei: bigint;
    /** deployerOut + gas - sweepBack: what the run really costs the deployer if everything goes to plan. */
    deployerNetWei: bigint;
    /** The most the deployer must hold now: the full funding and its gas, no sweep counted. */
    deployerNeedsWei: bigint;
  };
  moves: { symbol: string; percent: number; ethInWei: bigint }[];
}

export function buildRunPlan(input: PlanInput): RunPlan {
  const thr = input.thresholdPct ?? SCENARIO.thresholdPct;
  const sweep = input.sweep ?? true;
  const { habit, over, decline } = input.tokens;
  const steps: RunStep[] = [];
  const add = (s: Omit<RunStep, "n" | "gas" | "gasBasis" | "valueWei"> & Partial<Pick<RunStep, "gas" | "gasBasis" | "valueWei">>) =>
    steps.push({ n: steps.length + 1, valueWei: 0n, gas: 0n, gasBasis: "n/a", ...s });

  // The throwaway owner's own setup: fund, deploy, allow x3, deposit (shared with base-smoke-owner.ts, one source of truth).
  for (const s of input.ownerSteps) {
    add({ phase: "0 setup", actor: s.from, kind: "tx", what: s.what, valueWei: s.valueWei, gas: s.gas, gasBasis: s.gasBasis });
  }
  add({ phase: "0 setup", actor: "api", kind: "api", what: "GET /vault/deploy-config; POST /auth/nonce, /auth/verify (EIP-191 sign-in, session cookie); POST /vault/register { vaultAddress, txHash }" });
  const slip = charterSlippageBps(minBig(habit.reserveEthWei, over.reserveEthWei, decline.reserveEthWei));
  add({ phase: "0 setup", actor: "api", kind: "api", what: `set limits: POST /charter (per-trade ${formatEther(SMOKE_PER_TRADE_LIMIT)} ETH, daily cap ${formatEther(SMOKE_DAILY_CAP)} ETH, max slippage ${slip} bps, ${habit.symbol}, ${over.symbol}, ${decline.symbol} allowed); no vault tx needed when the chain already matches` });

  const mover = (phase: string, t: TokenRef) => {
    const m = moverEthIn(t.reserveEthWei, thr);
    add({ phase, actor: "mover", kind: "tx", what: `swapExactETHForTokens: buy ${t.symbol} to push its price up about ${m.percent}%`, valueWei: m.ethIn, gas: TYPICAL.moverSwap, gasBasis: "typical", live: true });
    return m;
  };
  const moves: RunPlan["moves"] = [];
  const track = (t: TokenRef, m: { percent: number; ethIn: bigint }) => moves.push({ symbol: t.symbol, percent: m.percent, ethInWei: m.ethIn });

  add({ phase: "1 habit", actor: "api", kind: "api", what: `POST /chat: teach "buy ${SCENARIO.inLimitEth} ETH of ${habit.symbol} when it rises ${thr}% within ${SCENARIO.windowMin} min"; read the make_card block; POST /cards { confirmed: true } (falls back to POST /cards with the same numbers, loudly, if the model fails)` });
  add({ phase: "1 habit", actor: "worker", kind: "wait", what: `wait ${SCENARIO.baseWaitMs / 1000}s for at least two recorded ${habit.symbol} price points` });
  track(habit, mover("1 habit", habit));
  add({ phase: "1 habit", actor: "worker", kind: "worker-tx", what: `agent swap: in-limit buy of ${SCENARIO.inLimitEth} ETH of ${habit.symbol} from the vault (allow)`, valueWei: parseEther(SCENARIO.inLimitEth), gas: TYPICAL.agentSwap, gasBasis: "typical" });

  add({ phase: "2 over-limit", actor: "api", kind: "api", what: `POST /cards x2: ${over.symbol} and ${decline.symbol}, buy ${SCENARIO.overLimitEth} ETH each (over the per-trade limit, under the daily cap)` });
  add({ phase: "2 over-limit", actor: "worker", kind: "wait", what: `wait ${SCENARIO.baseWaitMs / 1000}s for base price points` });
  track(over, mover("2 over-limit", over));
  track(decline, mover("2 over-limit", decline));
  add({ phase: "2 over-limit", actor: "worker", kind: "wait", what: "wait for two pending approvals (verdict ask, failed check per_trade_limit)" });
  add({ phase: "2 over-limit", actor: "owner", kind: "tx", what: `ownerSwap(${over.symbol}, ${SCENARIO.overLimitEth} ETH, minOut as the request says): the call GET /approvals gives, encoded with the browser's encodeCall`, valueWei: 0n, gas: TYPICAL.ownerSwap, gasBasis: "cap" });
  add({ phase: "2 over-limit", actor: "api", kind: "api", what: `POST /approvals/:id { approved: true, txId }; the second request: POST /approvals/:id { approved: false }; pause both cards` });

  add({ phase: "3 revoke", actor: "owner", kind: "tx", what: "vault.setAgent(0x0): revoke the agent (POST /wallet/agent/revoke gives the call)", gas: TYPICAL.setAgent, gasBasis: "typical" });
  add({ phase: "3 revoke", actor: "api", kind: "api", what: "POST /wallet/agent/confirm; GET /status must show wallet.agentActive = false (the UI reads \"Agent · key revoked\"); arm a fresh card on " + decline.symbol + " (tNVDA is in the worker's 5-minute gap after the approved trade)" });
  add({ phase: "3 revoke", actor: "worker", kind: "wait", what: `wait ${SCENARIO.baseWaitMs / 1000}s for base price points` });
  track(decline, mover("3 revoke", decline));
  add({ phase: "3 revoke", actor: "worker", kind: "wait", what: "wait for the decision: refused on the paused/revoked check, no transaction, no balance change" });

  add({ phase: "4 restore", actor: "owner", kind: "tx", what: "vault.setAgent(agent): restore the agent (POST /wallet/agent gives the call)", gas: TYPICAL.setAgent, gasBasis: "typical" });
  add({ phase: "4 restore", actor: "api", kind: "api", what: `POST /wallet/agent/confirm; GET /status agentActive = true; pause the revoke-test card; arm a fresh card on ${decline.symbol}` });
  add({ phase: "4 restore", actor: "worker", kind: "wait", what: `wait ${SCENARIO.baseWaitMs / 1000}s for base price points` });
  track(decline, mover("4 restore", decline));
  add({ phase: "4 restore", actor: "worker", kind: "worker-tx", what: `agent swap: in-limit buy of ${SCENARIO.inLimitEth} ETH of ${decline.symbol} from the vault (allow)`, valueWei: parseEther(SCENARIO.inLimitEth), gas: TYPICAL.agentSwap, gasBasis: "typical" });

  if (sweep) {
    add({ phase: "5 cleanup", actor: "owner", kind: "tx", what: "vault.withdraw(all ETH left in the vault) back to the throwaway owner", gas: TYPICAL.withdraw, gasBasis: "typical" });
    add({ phase: "5 cleanup", actor: "owner", kind: "tx", what: `send the owner's remaining ETH (less ${formatEther(SCENARIO.sweepReserveWei)} ETH reserve) back to the deployer`, gas: TYPICAL.transfer, gasBasis: "typical", valueWei: 0n });
  }

  const gasOf = (actor: Actor, kind: RunStep["kind"] = "tx") => steps.filter((s) => s.actor === actor && s.kind === kind).reduce((a, s) => a + s.gas * input.gasPrice, 0n);
  const fund = input.ownerSteps.find((s) => s.from === "deployer")?.valueWei ?? SMOKE_OWNER_FUND;
  const moverSpend = moves.reduce((a, m) => a + m.ethInWei, 0n);
  const vaultSpend = parseEther(SCENARIO.inLimitEth) * 2n + parseEther(SCENARIO.overLimitEth); // the agent's two buys and the owner-approved one
  const ownerLeft = (sweep ? fund - SMOKE_DEPOSIT - gasOf("owner") - SCENARIO.sweepReserveWei : 0n) + (sweep ? SMOKE_DEPOSIT - vaultSpend : 0n);
  const sweepBack = sweep && ownerLeft > 0n ? ownerLeft : 0n;
  const deployerGas = gasOf("deployer");
  const budget = {
    deployerOutWei: fund,
    deployerGasWei: deployerGas,
    ownerGasWei: gasOf("owner"),
    moverSpendWei: moverSpend,
    moverGasWei: gasOf("mover"),
    vaultSpendWei: vaultSpend,
    sweepBackEstWei: sweepBack,
    deployerNetWei: fund + deployerGas - sweepBack,
    deployerNeedsWei: fund + deployerGas,
  };

  return { steps, hash: runPlanHash(steps, input, slip), charterSlippageBps: slip, budget, moves };
}

function minBig(...v: bigint[]): bigint {
  return v.reduce((a, b) => (b < a ? b : a));
}

/** sha256 over what the run commits to: steps (without live amounts and gas), addresses, scenario numbers. The random owner is not in it. */
export function runPlanHash(steps: RunStep[], input: Pick<PlanInput, "addresses" | "tokens" | "apiUrl">, slippageBps: number): string {
  const lc = (a: string) => a.toLowerCase();
  return createHash("sha256")
    .update(
      JSON.stringify({
        steps: steps.map((s) => [s.n, s.phase, s.actor, s.kind, s.what, s.live ? null : s.valueWei.toString()]),
        addresses: Object.fromEntries(Object.entries(input.addresses).map(([k, v]) => [k, lc(v)])),
        tokens: [input.tokens.habit, input.tokens.over, input.tokens.decline].map((t) => [t.symbol, lc(t.address)]),
        scenario: { ...SCENARIO, sweepReserveWei: SCENARIO.sweepReserveWei.toString() },
        limits: [SMOKE_PER_TRADE_LIMIT, SMOKE_DAILY_CAP, SMOKE_DEPOSIT, SMOKE_OWNER_FUND].map(String),
        slippageBps,
        apiUrl: input.apiUrl,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

/** Human-readable plan. Contains no key and no owner address (the owner does not exist until --execute). */
export function describeRunPlan(plan: RunPlan, gasPrice: bigint): string {
  const eth = (w: bigint) => formatEther(w);
  const b = plan.budget;
  return [
    ...plan.steps.map((s) => {
      const money = s.kind === "tx" || s.kind === "worker-tx" ? `\n      moves ${s.live ? "about " : ""}${eth(s.valueWei)} ETH, gas ${s.gas} (${s.gasBasis}) = ${eth(s.gas * gasPrice)} ETH at the current gas price` : "";
      return `${String(s.n).padStart(2)}. [${s.phase}] [${s.actor}${s.kind === "api" ? "" : s.kind === "worker-tx" ? " tx" : ` ${s.kind}`}] ${s.what}${money}`;
    }),
    "",
    `Charter max slippage: ${plan.charterSlippageBps} bps (the 0.0004 ETH buy in a 0.01 ETH pool is about ${estimateBuySlippageBps(parseEther("0.01"), parseEther("0.0004"))} bps; the default 100 would refuse even the 0.0001 ETH buy)`,
    "ETH BUDGET (gas = L2 execution at the current price; the L1 data fee is extra and small)",
    `  deployer pays out    ${eth(b.deployerOutWei)} ETH (funding the throwaway owner) + ${eth(b.deployerGasWei)} gas`,
    `  deployer must hold   at least ${eth(b.deployerNeedsWei)} ETH`,
    `  owner gas            ${eth(b.ownerGasWei)} ETH (inside the funding)`,
    `  vault spends         ${eth(b.vaultSpendWei)} ETH (two agent buys of ${SCENARIO.inLimitEth}, one approved ownerSwap of ${SCENARIO.overLimitEth})`,
    `  market mover spends  about ${eth(b.moverSpendWei)} ETH (${plan.moves.length} buys; stays in the pools) + ${eth(b.moverGasWei)} gas`,
    `  swept back to deployer, best case  about ${eth(b.sweepBackEstWei)} ETH`,
    `  deployer net cost, if all goes to plan  about ${eth(b.deployerNetWei)} ETH`,
  ].join("\n");
}

// ---------------------------------------------------------------- secret-safe output
export class SecretLeakError extends Error {}

/** Throws when `text` contains any registered secret (with or without 0x, any case). Used for every line printed and every file written. */
export function assertNoSecret(text: string, secrets: Iterable<string>): void {
  const hay = text.toLowerCase();
  for (const s of secrets) {
    const bare = s.toLowerCase().replace(/^0x/, "");
    if (bare.length >= 16 && hay.includes(bare)) throw new SecretLeakError("refusing to print or write: the text contains secret material (a private key or a session id)");
  }
}

export interface Logger {
  log(line: string): void;
  addSecret(value: string): void;
  /** Check text that goes somewhere other than the console (a file) against the same secrets. */
  guard(text: string): string;
  lines: string[];
}

export function createLogger(sink: (line: string) => void, secrets: string[] = []): Logger {
  const set = new Set(secrets);
  const lines: string[] = [];
  return {
    lines,
    addSecret: (v) => void (v && set.add(v)),
    guard(text) {
      assertNoSecret(text, set);
      return text;
    },
    log(line) {
      assertNoSecret(line, set); // throws before anything is printed
      lines.push(line);
      sink(line);
    },
  };
}

/** JSON with bigints as decimal strings. */
export const toJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);

// ---------------------------------------------------------------- polling
export class PollTimeout extends Error {}

export async function pollUntil<T>(
  what: string,
  probe: () => Promise<{ done: true; value: T } | { done: false; seen: string }>,
  opts: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<T> {
  const timeout = opts.timeoutMs ?? SCENARIO.stepTimeoutMs;
  const interval = opts.intervalMs ?? SCENARIO.pollMs;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const start = now();
  let seen = "nothing yet";
  for (;;) {
    const r = await probe();
    if (r.done) return r.value;
    seen = r.seen;
    if (now() - start >= timeout) throw new PollTimeout(`timed out after ${Math.round(timeout / 1000)}s waiting for: ${what}. Last seen: ${seen}`);
    await sleep(interval);
  }
}

// ---------------------------------------------------------------- HTTP client
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly path: string,
  ) {
    super(`${path} -> HTTP ${status}: ${message}`);
  }
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  text(): Promise<string>;
  headers: { get(name: string): string | null; getSetCookie?: () => string[] };
}>;

/** A minimal JSON client with a cookie jar. `onSecret` is told every cookie value so the logger can refuse to print it. */
export class ApiClient {
  private cookies = new Map<string, string>();
  constructor(
    readonly baseUrl: string,
    private readonly fetchImpl: FetchLike,
    private readonly extraHeaders: Record<string, string> = {},
    private readonly onSecret: (v: string) => void = () => {},
  ) {}

  get signedIn(): boolean {
    return this.cookies.size > 0;
  }

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = { ...this.extraHeaders };
    if (json) h["content-type"] = "application/json";
    if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    return h;
  }

  private remember(res: Awaited<ReturnType<FetchLike>>): void {
    const list = res.headers.getSetCookie?.() ?? (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")!] : []);
    for (const c of list) {
      const m = /^([^=;\s]+)=([^;]*)/.exec(c);
      if (!m) continue;
      if (m[2] === "") this.cookies.delete(m[1]!);
      else {
        this.cookies.set(m[1]!, m[2]!);
        this.onSecret(m[2]!);
        try {
          this.onSecret(decodeURIComponent(m[2]!));
        } catch {
          // not URI-encoded
        }
      }
    }
  }

  async request<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await this.fetchImpl(this.baseUrl + path, { method, headers: this.headers(body !== undefined), signal: AbortSignal.timeout(60_000), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    this.remember(res);
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new ApiError(res.status, typeof (data as { error?: unknown })?.error === "string" ? (data as { error: string }).error : String(text).slice(0, 300), path);
    return { status: res.status, data: data as T };
  }
  get = <T = unknown>(path: string) => this.request<T>("GET", path).then((r) => r.data);
  post = <T = unknown>(path: string, body?: unknown) => this.request<T>("POST", path, body ?? {}).then((r) => r.data);
  patch = <T = unknown>(path: string, body: unknown) => this.request<T>("PATCH", path, body).then((r) => r.data);

  /** POST /chat and read the whole event stream (it ends with done or error). */
  async chat(messages: { role: "user" | "assistant"; content: string }[]): Promise<SseEvent[]> {
    const res = await this.fetchImpl(this.baseUrl + "/chat", { method: "POST", headers: this.headers(true), body: JSON.stringify({ messages }), signal: AbortSignal.timeout(150_000) });
    this.remember(res);
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 300);
      try {
        msg = (JSON.parse(text) as { error?: string }).error ?? msg;
      } catch {
        // not JSON
      }
      throw new ApiError(res.status, msg, "/chat");
    }
    return parseSse(text);
  }
}

export interface SseEvent {
  event: string;
  data: unknown;
}
export function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    let event = "message";
    const data: string[] = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length === 0) continue;
    try {
      out.push({ event, data: JSON.parse(data.join("\n")) });
    } catch {
      out.push({ event, data: data.join("\n") });
    }
  }
  return out;
}

// ---------------------------------------------------------------- chat-taught card
export interface CardShape {
  sourceText: string;
  conditions: { priceChangePct: number; windowMin: number; minMinutesSinceLastTrade: number; maxExposurePct: number };
  action: { side?: "buy" | "sell"; tokenOut: string; sizeAmount?: number; sellPct?: number };
}

export interface ChatOutcome {
  /** The make_card block's card, when the model prepared one. */
  card: CardShape | null;
  /** Why there is none (model error, questions, no block). */
  why: string | null;
  assistantText: string;
}

/** Reads the chat stream: the make_card block (prefill), an error event, or questions. Pure. */
export function readChatCard(events: SseEvent[]): ChatOutcome {
  let text = "";
  let card: CardShape | null = null;
  let why: string | null = null;
  for (const e of events) {
    const d = e.data as Record<string, any> | null;
    if (e.event === "text" && typeof d?.delta === "string") text += d.delta;
    if (e.event === "error") why = `chat error event: ${String(d?.error ?? "unknown")}`;
    if (e.event === "tool" && d?.name === "block" && d.payload?.kind === "make_card") {
      if (d.payload.prefill?.card) card = d.payload.prefill.card as CardShape;
      else why = `make_card block had no prefill${d.payload.questions?.length ? ` (questions: ${d.payload.questions.join(" | ")})` : ""}`;
    }
  }
  if (!card && !why) why = events.some((e) => e.event === "done") ? "the model finished without showing a make_card block" : "the chat stream ended without done";
  return { card, why, assistantText: text.trim() };
}

/** The chat card is used only if it still means the scenario: a buy of the habit token, a rise, in limit, quick enough. Pure. */
export function checkChatCard(card: CardShape, habitTokenId: string): string[] {
  const p: string[] = [];
  const a = card.action;
  if ((a.side ?? "buy") !== "buy") p.push("not a buy");
  if (a.tokenOut?.toLowerCase() !== habitTokenId.toLowerCase()) p.push(`token is ${a.tokenOut}, not ${habitTokenId}`);
  const size = a.sizeAmount ?? NaN;
  if (!(size >= 0.00005 && size <= Number(SMOKE_PER_TRADE_LIMIT) / 1e18)) p.push(`size ${size} ETH is outside 0.00005..0.0002 (it must be an in-limit buy)`);
  const c = card.conditions;
  if (!(c.priceChangePct > 0 && c.priceChangePct <= 5)) p.push(`priceChangePct ${c.priceChangePct} is not a rise of at most 5%`);
  if (!(c.windowMin >= 1 && c.windowMin <= 10)) p.push(`windowMin ${c.windowMin} is not 1..10`);
  if (!(c.minMinutesSinceLastTrade >= 5 && c.minMinutesSinceLastTrade <= 60)) p.push(`minMinutesSinceLastTrade ${c.minMinutesSinceLastTrade} is not 5..60`);
  return p;
}

export const habitCardInput = (tokenId: string, sizeEth: string, sourceText: string): CardShape => ({
  sourceText,
  conditions: { priceChangePct: SCENARIO.thresholdPct, windowMin: SCENARIO.windowMin, minMinutesSinceLastTrade: SCENARIO.minWaitMin, maxExposurePct: SCENARIO.maxExposurePct },
  action: { tokenOut: tokenId.toLowerCase(), sizeAmount: Number(sizeEth) },
});

// ---------------------------------------------------------------- decisions and approvals
export interface DecisionRow {
  id: number;
  event: string;
  verdict: "allow" | "ask" | "refuse";
  failedCheck: string | null;
  txId: string | null;
  txStatus: string | null;
  explanation: string;
  intent: { amountIn: string; tokenOut: string };
  card: { id: string };
}
export interface ApprovalRow {
  id: string;
  status: string;
  txId: string | null;
  call: { fn: string; args: (string | boolean)[]; gas: number; contractId: string; label: string } | null;
  card: { id: string };
}

/** The newest "evaluated" decision of a card matching `pred`, or undefined. */
export function findDecision(rows: DecisionRow[], cardId: string, pred: (d: DecisionRow) => boolean = () => true): DecisionRow | undefined {
  return rows.filter((d) => d.card.id === cardId && d.event === "evaluated" && pred(d)).sort((a, b) => b.id - a.id)[0];
}

export const cardRef = (id: string) => id.slice(0, 8);

/** ETH cost of a receipt: L2 execution plus the L1 data fee when the node reports it. */
export function receiptCostWei(r: { gasUsed?: bigint; effectiveGasPrice?: bigint; l1Fee?: bigint | null }): bigint {
  return (r.gasUsed ?? 0n) * (r.effectiveGasPrice ?? 0n) + (r.l1Fee ?? 0n);
}

export const scanUrl = (hash: string, base = "https://sepolia.basescan.org") => `${base}/tx/${hash}`;

export type { Address, Hex };

// ---------------------------------------------------------------- the browser's call encoder
/**
 * The same encoding as apps/web/lib/wallet/encode.ts (encodeCall): the api's Call -> calldata, gas and value, from the one walletAbi.
 * A copy because tsc here cannot compile the web app's extensionless imports; smoke-run-lib.test.ts runs both on the same calls and
 * compares them, so the two cannot drift apart unnoticed.
 */
export interface ApiCall {
  contractId: string;
  fn: string;
  args: (string | boolean)[];
  gas: number;
  payableEth?: string;
  label: string;
}
export function encodeApiCall(call: ApiCall): { contractId: Address; gas: number; data: Hex; valueWei: bigint | null } {
  const abi = (walletAbi as readonly { type: string; name?: string }[]).find((i) => i.type === "function" && i.name === call.fn) as AbiFunction | undefined;
  if (!abi) throw new Error(`AlterVault has no function ${call.fn}`);
  if (call.args.length !== abi.inputs.length) throw new Error(`${call.fn} takes ${abi.inputs.length} arguments, got ${call.args.length}`);
  const args = abi.inputs.map((input, i) => {
    const v = call.args[i]!;
    if (input.type === "bool") {
      if (typeof v !== "boolean") throw new Error(`${call.fn} expects true or false`);
      return v;
    }
    if (typeof v !== "string") throw new Error(`${call.fn} expects a ${input.type}`);
    if (input.type === "address") {
      if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${call.fn} expects an address, got ${v}`);
      return v;
    }
    if (/^uint\d*$/.test(input.type)) {
      if (!/^\d+$/.test(v)) throw new Error(`${call.fn} expects a whole number, got ${v}`);
      return BigInt(v);
    }
    throw new Error(`${call.fn} has an argument of unsupported type ${input.type}`);
  });
  if (!Number.isInteger(call.gas) || call.gas <= 0) throw new Error(`${call.fn} needs a positive gas limit`);
  let valueWei: bigint | null = null;
  if (call.payableEth !== undefined) {
    if (abi.stateMutability !== "payable") throw new Error(`${call.fn} cannot receive ETH`);
    if (!/^\d+(?:\.\d{1,18})?$/.test(call.payableEth.trim())) throw new Error(`"${call.payableEth}" is not an ETH amount`);
    valueWei = parseEther(call.payableEth.trim());
  }
  const data = encodeFunctionData({ abi: [abi], functionName: call.fn, args } as Parameters<typeof encodeFunctionData>[0]);
  return { contractId: call.contractId.toLowerCase() as Address, gas: call.gas, data, valueWei };
}
