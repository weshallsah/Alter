// The gates of the Phase B to G run (see docs/harness.md). Read-only: no gate
// here sends a transaction. Each check prints PASS or FAIL; the result is
// appended to docs/gate_log.md. Exit code 1 if any check fails.
//
//   pnpm --filter @alter/scripts gate <preflight|b|c|d|e|g|all>
import { execSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { demoMode, demoModeOffMessage, getHistory, loadRootEnv, mirrorUrl } from "@alter/chain";
import { HcsDecisionMessageSchema, extractHabits, habitToCard, replayCard, type PricePoint, type Trade } from "@alter/core";

loadRootEnv();
const root = fileURLToPath(new URL("../", import.meta.url));
const results: { gate: string; check: string; pass: boolean; detail: string }[] = [];
const check = (gate: string, name: string, pass: boolean, detail = "") => {
  results.push({ gate, check: name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  [${gate}] ${name}${detail ? `: ${detail}` : ""}`);
};

/** Run a package's unit tests and report the summary line. */
function tests(gate: string, filter: string) {
  try {
    const out = execSync(`pnpm --filter ${filter} test`, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const line = out.split("\n").find((l) => /^\s*Tests\s/.test(l))?.trim() ?? "ran";
    check(gate, `${filter} tests`, true, line);
  } catch (err) {
    const out = String((err as { stdout?: string }).stdout ?? err);
    check(gate, `${filter} tests`, false, out.split("\n").filter((l) => /FAIL|Tests\s|Error/.test(l)).slice(0, 4).join(" | "));
  }
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (["node_modules", "dist", ".next", "drizzle"].includes(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

/** A made-up history: `rounds` times the price drops 0.6%, the account buys 2 HBAR ten seconds later, the price recovers. */
function dipHistory(rounds: number): { trades: Trade[]; prices: PricePoint[] } {
  const token = "0.0.1183558";
  const t0 = Date.parse("2026-12-01T10:00:00.000Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const prices: PricePoint[] = [{ at: iso(t0 - 600_000), price: 0.02 }];
  const trades: Trade[] = [];
  for (let i = 0; i < rounds; i++) {
    const t = t0 + i * 180_000;
    prices.push({ at: iso(t), price: 0.02 * 0.994 }, { at: iso(t + 10_000), price: 0.02 * 0.9941 }, { at: iso(t + 40_000), price: 0.02 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "HBAR", tokenOut: token, amountIn: 2, amountOut: 100, txId: `0.0.5@${1000 + i}.000000001` });
  }
  return { trades, prices };
}
const habitsIn = (h: { trades: Trade[]; prices: PricePoint[] }) => extractHabits(h.trades, { "0.0.1183558": h.prices });

async function apiGet<T>(path: string): Promise<T> {
  const base = (process.env.GATE_API_URL ?? `http://localhost:${process.env.API_PORT ?? 3001}`).replace(/\/$/, "");
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const gates: Record<string, () => Promise<void>> = {
  async preflight() {
    const [major, minor] = process.versions.node.split(".").map(Number) as [number, number];
    check("preflight", "Node 22.10 or newer", major > 22 || (major === 22 && minor >= 10), process.versions.node);
    const names = ["OWNER_ACCOUNT_ID", "AGENT_ACCOUNT_ID", "MARKET_MOVER_ACCOUNT_ID", "SAUCE_TOKEN_ID", "SAUCERSWAP_ROUTER", "WHBAR_TOKEN_ID", "SMART_WALLET_ADDRESS", "HCS_TOPIC_ID"];
    const missing = names.filter((n) => !process.env[n]);
    check("preflight", ".env has the IDs the run needs", missing.length === 0, missing.length ? `missing ${missing.join(", ")}` : "");
    try {
      const res = await fetch(`${mirrorUrl()}/api/v1/network/supply`, { signal: AbortSignal.timeout(10_000) });
      check("preflight", "mirror node reachable", res.ok, `HTTP ${res.status}`);
    } catch (err) {
      check("preflight", "mirror node reachable", false, String(err));
    }
  },

  /** Phase B: trades and prices come back live, or the labelled sample loads through the same interface. */
  async b() {
    tests("b", "@alter/chain");
    const account = process.env.MARKET_MOVER_ACCOUNT_ID ?? "";
    try {
      const h = await getHistory(account, "testnet");
      const points = Object.values(h.pricesByToken).reduce((n, p) => n + p.length, 0);
      check("b", `live history of ${account}`, h.source === "live" && h.trades.length >= 1 && points >= 2, `${h.trades.length} trades, ${points} price points`);
    } catch (err) {
      check("b", `live history of ${account}`, false, err instanceof Error ? err.message : String(err));
    }
    try {
      const s = await getHistory(account, "testnet", { sample: true });
      check("b", "sample fallback loads and is labelled", s.source === "sample" && Boolean(s.label) && s.trades.length >= 1, s.label ?? "no label");
    } catch (err) {
      check("b", "sample fallback loads and is labelled", false, err instanceof Error ? err.message : String(err));
    }
  },

  async c() {
    tests("c", "@alter/core");
    const eight = habitsIn(dipHistory(8));
    check("c", "8 buys after a 0.6% drop give one habit", eight.length === 1 && eight[0]!.count === 8 && eight[0]!.medianDipPct === -0.6 && eight[0]!.medianSize === 2, JSON.stringify(eight[0] ? { ...eight[0], evidenceTxIds: eight[0].evidenceTxIds.length } : null));
    check("c", "4 such buys (below the minimum of 5) give none", habitsIn(dipHistory(4)).length === 0);
    const flat = dipHistory(8);
    check("c", "8 buys with no drop before them give none", extractHabits(flat.trades, { "0.0.1183558": [{ at: flat.prices[0]!.at, price: 0.02 }] }).length === 0);
  },

  async d() {
    const made = dipHistory(8);
    const habit = habitsIn(made)[0];
    if (!habit) return check("d", "replay of a made-up habit", false, "no habit found");
    const report = replayCard(habitToCard(habit), made.prices, made.trades);
    check("d", "replay of a made-up habit: 8 fires, all 8 match the buys", report.fired === 8 && report.coincided === 8 && report.extra === 0 && report.missed === 0, `fired ${report.fired}, coincided ${report.coincided}, extra ${report.extra}, missed ${report.missed}`);
    const never = replayCard({ ...habitToCard(habit), conditions: { ...habitToCard(habit).conditions, priceChangePct: -5 } }, made.prices, made.trades);
    check("d", "a card that asks for a 5% drop never fires and misses all 8", never.fired === 0 && never.missed === 8);
    check("d", "report has no profit or loss field", !/profit|loss|pnl|return/i.test(JSON.stringify(report)));
  },

  async e() {
    tests("e", "@alter/worker");
    const base = { v: 1, type: "decision", agent: "0.0.1", intentHash: "a", cardId: "b", verdict: "allow", failedCheck: null, charterHash: "c", txId: null, ts: new Date().toISOString() };
    check("e", "HCS decision entry carries evidenceHash", HcsDecisionMessageSchema.parse({ ...base, evidenceHash: "abc" }).evidenceHash === "abc");
    check("e", "HCS entries without it stay valid", HcsDecisionMessageSchema.safeParse(base).success);
    // Suggestions are a fixed rule, never a model, and accepting one needs the owner's confirmation.
    const feedback = readFileSync(join(root, "packages/core/src/feedback.ts"), "utf8");
    check("e", "suggestions come from a fixed rule (feedback.ts imports no LLM code)", !/llm|anthropic|completeJson/i.test(feedback));
    const proposalsRoute = readFileSync(join(root, "apps/api/src/routes/proposals.ts"), "utf8");
    check("e", "accepting a suggestion requires confirmed: true", /accept: z\.literal\(true\), confirmed: z\.literal\(true\)/.test(proposalsRoute));
    check("e", "migration for the habit columns exists", existsSync(join(root, "packages/db/drizzle/0002_habits.sql")));
  },

  /** Phase G, against the running API: tests, the web build, and the three sample jobs of docs/brief.md. */
  async g() {
    // Sample job 1 reads the seeded owner history, which the API shows only in demo mode.
    if (!demoMode()) {
      check("g", "demo mode is on (ALTER_DEMO=1)", false, demoModeOffMessage("Gate G").replace(/\s*\n+\s*/g, " "));
      return;
    }
    tests("g", "@alter/api");
    tests("g", "@alter/web");
    try {
      execSync("pnpm --filter @alter/web build", { cwd: root, stdio: "ignore" });
      check("g", "web build", true);
    } catch {
      check("g", "web build", false, "next build failed");
    }
    interface Habits { source: string; isOwner: boolean; tradeCount: number; seededTradeCount: number; habits: { seeded: boolean; habit: { count: number; evidenceTxIds: string[] }; replay: { fired: number; coincided: number; extra: number; missed: number; realTrades: number; fires: { matchedTxId?: string }[] } | null }[] }
    /** Every buy the replay paired with a fire is one of the habit's evidence buys, and every evidence buy is paired. */
    const pairsEvidence = (x: Habits["habits"][number]) => {
      const matched = (x.replay?.fires ?? []).flatMap((f) => (f.matchedTxId ? [f.matchedTxId] : []));
      return matched.length === x.habit.count && matched.every((id) => x.habit.evidenceTxIds.includes(id));
    };
    const job = async (name: string, path: string, ok: (h: Habits) => boolean, say: (h: Habits) => string) => {
      try {
        const h = await apiGet<Habits>(path);
        check("g", name, ok(h), say(h));
      } catch (err) {
        check("g", name, false, err instanceof Error ? err.message : String(err));
      }
    };
    await job("sample job 1: the seeded owner account shows one habit, labelled seeded", "/habits?refresh=1", (h) => h.source === "live" && h.isOwner && h.habits.length === 1 && h.habits[0]!.seeded && pairsEvidence(h.habits[0]!) && h.habits[0]!.replay!.missed === h.habits[0]!.replay!.realTrades - h.habits[0]!.habit.count, (h) => `${h.tradeCount} trades (${h.seededTradeCount} seeded), ${h.habits.length} habit(s), ${h.habits[0]?.habit.count ?? 0} supporting buys, replay fired ${h.habits[0]?.replay?.fired ?? 0}, paired with ${h.habits[0]?.replay?.coincided ?? 0} evidence buys, ${h.habits[0]?.replay?.extra ?? 0} extra, ${h.habits[0]?.replay?.missed ?? 0} missed`);
    await job("sample job 2: the market-mover account shows 0 habits", `/habits?account=${process.env.MARKET_MOVER_ACCOUNT_ID}`, (h) => h.tradeCount > 0 && h.habits.length === 0 && !h.isOwner, (h) => `${h.tradeCount} trades, ${h.habits.length} habits`);
    await job("sample job 3: a mainnet account is read, view only", "/habits?account=0.0.2007985&network=mainnet", (h) => h.source === "live" && h.tradeCount > 0 && !h.isOwner, (h) => `${h.tradeCount} trades, ${h.habits.length} habit(s)`);
  },
};

const which = process.argv[2] ?? "all";
const order = which === "all" ? Object.keys(gates) : [which];
for (const name of order) {
  const run = gates[name];
  if (!run) {
    console.error(`gate: unknown gate "${name}". Use one of: ${Object.keys(gates).join(", ")}, all`);
    process.exit(1);
  }
  await run();
}

const failed = results.filter((r) => !r.pass);
const logPath = join(root, "docs/gate_log.md");
if (!existsSync(logPath)) appendFileSync(logPath, "# Gate log\n\nAppended by `scripts/gate.ts` and `scripts/gate-run.ts`.\n");
appendFileSync(
  logPath,
  `\n## ${new Date().toISOString()} gate ${which}: ${failed.length === 0 ? "PASS" : "FAIL"}\n\n${results.map((r) => `- ${r.pass ? "PASS" : "FAIL"} [${r.gate}] ${r.check}${r.detail ? `: ${r.detail}` : ""}`).join("\n")}\n`,
);
console.log(failed.length === 0 ? `\ngate ${which}: PASS` : `\ngate ${which}: FAIL (${failed.length})`);
process.exit(failed.length === 0 ? 0 : 1);
