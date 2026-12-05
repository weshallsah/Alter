// The Phase F gate: the whole flow in one command-line run, on TESTNET, against
// the running stack (API and worker). It sends real transactions.
//
//   pnpm --filter @alter/scripts gate-run
//
// Steps, each printed as PASS or FAIL and appended to docs/gate_run.md:
//   1. read the owner's swap history        4. arm the habit's card
//   2. extract habits                       5. a price drop triggers a real swap (allow)
//   3. replay the draft card                6. a larger move with a larger size creates a
//                                              scheduled transaction that runs only when
//                                              the owner signs (ask)
//                                           7. with the token banned, the intent is refused
//
// The price drops are made by the market-mover account (staged, disclosed).
// The Charter is restored at the end and the card is left paused.
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assertTestnet, demoMode, demoModeOffMessage, getPool, getScheduleExecution, hashscanTx, loadRootEnv, mirrorGet, requireEnv } from "@alter/chain";
import { createMover, sleep, type Mover } from "./mover-lib.js";

loadRootEnv();
assertTestnet();
const API = (process.env.GATE_API_URL ?? `http://localhost:${process.env.API_PORT ?? 3001}`).replace(/\/$/, "");
const tokenId = requireEnv("SAUCE_TOKEN_ID");
const logPath = fileURLToPath(new URL("../docs/gate_run.md", import.meta.url));
const lines: string[] = [];
let failed = 0;

function step(n: number, name: string, pass: boolean, detail: string) {
  if (!pass) failed++;
  const line = `${pass ? "PASS" : "FAIL"}  ${n}. ${name}: ${detail}`;
  console.log(line);
  lines.push(`- ${line}`);
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(180_000),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${data?.error ?? ""}`);
  return data as T;
}

interface DecisionRow {
  id: number;
  event: string;
  verdict: string;
  failedCheck: string | null;
  txId: string | null;
  txStatus: string | null;
  hcsSequence: number | null;
  hcsMessageUrl: string | null;
  card: { id: string };
}
interface Charter {
  allowedTokens: string[];
  bannedTokens: string[];
  maxTradeAmount: number;
  dailyCapAmount: number;
  maxSlippageBps: number;
  statement: string;
}
interface HabitsResponse {
  tradeCount: number;
  seededTradeCount: number;
  source: string;
  habits: {
    habit: { token: string; count: number; medianDipPct: number; medianSize: number; windowMin: number; evidenceTxIds: string[] };
    sentence: string;
    evidenceHash: string;
    draft: { conditions: { priceChangePct: number; windowMin: number; minMinutesSinceLastTrade: number }; action: { sizeAmount: number } };
    replay: { fired: number; coincided: number; extra: number; missed: number; realTrades: number; fires: { matchedTxId?: string }[] } | null;
  }[];
}

/** Wait for the worker's first decision for a card. */
async function waitForDecision(cardId: string, timeoutMs = 90_000): Promise<DecisionRow | null> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { decisions } = await api<{ decisions: DecisionRow[] }>("/decisions?limit=50");
    const hit = decisions.find((d) => d.card.id === cardId && d.event === "evaluated");
    if (hit) return hit;
    await sleep(3000);
  }
  return null;
}

/** The evidence hash as written to HCS for a decision, read back from the mirror node. */
async function hcsEvidenceHash(d: DecisionRow): Promise<string | null> {
  if (d.hcsSequence === null) return null;
  for (let i = 0; i < 8; i++) {
    try {
      const m = await mirrorGet<{ message: string }>(`/api/v1/topics/${requireEnv("HCS_TOPIC_ID")}/messages/${d.hcsSequence}`);
      return (JSON.parse(Buffer.from(m.message, "base64").toString("utf8")) as { evidenceHash?: string }).evidenceHash ?? null;
    } catch {
      await sleep(2000);
    }
  }
  return null;
}

/**
 * Stage a drop, wait for the card's decision, run `whileDown` (if given) while
 * the price is still down, then put the price back, also when something fails.
 */
async function dipAndWait(mover: Mover, percent: number, cardId: string, whileDown?: (d: DecisionRow | null) => Promise<void>) {
  const before = await getPool(tokenId);
  const move = await mover.dip(percent);
  console.log(`   market mover ${move.what}: ${hashscanTx(move.txId)}`);
  try {
    const decision = await waitForDecision(cardId);
    if (whileDown) await whileDown(decision);
    return decision;
  } finally {
    await sleep(3000);
    const back = await mover.restore(before.priceHbar);
    if (back) console.log(`   market mover ${back.what}`);
  }
}

/** The hash of the habit as step 2 saw it; the API refuses to arm if the history has changed since. */
let shownHash = "";
const arm = (edit?: Record<string, number>) =>
  api<{ card: { id: string; sentence: string } }>("/habits/arm", "POST", { token: tokenId, evidenceHash: shownHash, ...(edit ? { edit } : {}) });
/** A schedule made seconds ago may not be on the mirror node yet (it answers 404): try for about 20 seconds. */
async function scheduleState(scheduleId: string) {
  for (let i = 0; ; i++) {
    try {
      return await getScheduleExecution(scheduleId);
    } catch (err) {
      if (i >= 12) throw err;
      await sleep(1500);
    }
  }
}
const pause = (cardId: string) => api(`/cards/${cardId}/status`, "PATCH", { status: "paused" });

// Demo mode: the owner's history is seeded demo data, hidden unless ALTER_DEMO=1. Checked here and
// on the running API (it may have been started with other settings) before anything moves on chain.
if (!demoMode()) {
  console.error(`gate-run: ${demoModeOffMessage("The gate run")}`);
  process.exit(1);
}
const served = await api<{ demo: boolean }>("/config").catch((err: unknown) => {
  console.error(`gate-run: could not reach the API at ${API} (${err instanceof Error ? err.message : String(err)}). Start the stack first.`);
  process.exit(1);
});
if (!served.demo) {
  console.error(`gate-run: ALTER_DEMO=1 is in this shell, but the API at ${API} was started without it. Restart the api and worker with ALTER_DEMO=1 in .env.`);
  process.exit(1);
}

const mover = await createMover(tokenId);
let original: Charter | null = null;
let fallbackCharter: Charter | null = null;
let lastCard: string | null = null;
const startPrice = (await getPool(tokenId)).priceHbar;
try {
  await api("/health");
  const status = await api<{ worker: { secondsAgo: number; configured?: boolean } | null; wallet: { paused: boolean; balanceHbar: number; spentToday: number } | null }>("/status");
  if (!status.worker || status.worker.configured === false || status.worker.secondsAgo > 30) throw new Error("the worker is not running (start the stack first)");
  if (!status.wallet || status.wallet.paused) throw new Error("the wallet is missing or paused");
  if (status.wallet.balanceHbar < 6) throw new Error(`the wallet holds ${status.wallet.balanceHbar} HBAR; the run needs at least 6 (deposit some)`);

  // 1 to 3: history, habits, replay (all on the server, the same code the dashboard uses).
  const found = await api<HabitsResponse>("/habits");
  step(1, "read history", found.tradeCount > 0 && found.source === "live", `${found.tradeCount} owner swaps from the mirror node (${found.source}), ${found.seededTradeCount} of them seeded demo data`);
  const h = found.habits.find((x) => x.habit.token === tokenId);
  step(2, "extract habits", Boolean(h), h ? `${found.habits.length} habit(s). "${h.sentence}"` : "no habit for the token; run seed-history first");
  if (!h) throw new Error("no habit to arm");
  step(3, "replay", Boolean(h.replay) && h.replay!.coincided === h.habit.count && h.replay!.fires.every((f) => !f.matchedTxId || h.habit.evidenceTxIds.includes(f.matchedTxId)), h.replay ? `would have fired ${h.replay.fired} times: ${h.replay.coincided} matched real trades, ${h.replay.extra} extra, ${h.replay.missed} of ${h.replay.realTrades} real trades missed` : "no price series");

  // Charter for the run: the token allowed, a per-trade limit above the habit's size.
  const size = h.draft.action.sizeAmount;
  const trigger = Math.abs(h.draft.conditions.priceChangePct);
  const quiet = (Math.max(h.draft.conditions.windowMin, h.draft.conditions.minMinutesSinceLastTrade) * 60 + 20) * 1000;
  original = (await api<{ charter: Charter | null }>("/charter")).charter;
  // The daily cap must leave room for this run's two trades (one inside the limit, one above it)
  // on top of what was already spent today; otherwise step 6 is refused for the cap, not asked.
  const maxTrade = Math.max(2, Math.ceil(size));
  const needed = Math.ceil(status.wallet.spentToday + size + maxTrade + 1);
  const runCharter: Charter = {
    allowedTokens: [tokenId],
    bannedTokens: [],
    maxTradeAmount: maxTrade,
    dailyCapAmount: Math.max(10, Math.ceil(size) * 5, needed),
    maxSlippageBps: 100,
    statement: original?.statement ?? "Trade small amounts of SAUCE with my HBAR, the way I have traded it before.",
  };
  if (runCharter.dailyCapAmount > 10) console.log(`   ${status.wallet.spentToday} HBAR already spent today: the run uses a daily cap of ${runCharter.dailyCapAmount} HBAR and restores the Charter afterwards`);
  fallbackCharter = runCharter;
  await api("/charter", "POST", runCharter);

  // The mover must hold enough of the token for the largest drop.
  const bigDip = trigger * 1.6 + 0.15;
  const need = ((await mover.tokensForDrop(bigDip)) * 11n) / 10n;
  if ((await mover.tokenBalance()) < need) {
    const up = await mover.rise(0.4);
    console.log(`   market mover tops up its ${mover.token.symbol}: ${up.what}`);
    await sleep(quiet);
  }

  // 4. Arm.
  shownHash = h.evidenceHash;
  const armed = await arm();
  lastCard = armed.card.id;
  const listed = (await api<{ cards: { id: string; status: string; evidenceHash: string | null }[] }>("/cards")).cards.find((c) => c.id === armed.card.id);
  step(4, "arm a card", listed?.status === "armed" && listed.evidenceHash === h.evidenceHash, `card ${armed.card.id.slice(0, 8)} is ${listed?.status ?? "missing"}: ${armed.card.sentence}`);
  await sleep(20_000); // the worker needs two price points before the drop

  // 5. A drop inside the limits: the agent swaps through the wallet contract.
  const allow = await dipAndWait(mover, trigger + 0.15, armed.card.id);
  const onHcs = allow ? await hcsEvidenceHash(allow) : null;
  step(5, "a price drop triggers a real swap", allow?.verdict === "allow" && allow.txStatus === "SUCCESS", allow ? `verdict ${allow.verdict}, ${allow.txStatus}, ${allow.txId ? hashscanTx(allow.txId) : "no tx"}` : "no decision within 90 s");
  step(5, "the HCS entry carries the habit's evidence hash", onHcs === h.evidenceHash, `HCS #${allow?.hcsSequence ?? "?"} evidenceHash ${onHcs?.slice(0, 16) ?? "missing"}..., habit ${h.evidenceHash.slice(0, 16)}...`);
  await pause(armed.card.id);
  await sleep(quiet);

  // 6. A larger move and a size above the per-trade limit: the agent must ask.
  const big = await arm({ priceChangePct: -Number((trigger * 1.6).toFixed(2)), sizeAmount: runCharter.maxTradeAmount + 1 });
  lastCard = big.card.id;
  await sleep(20_000);
  // The schedule fixes the smallest acceptable output at the price the agent saw, so the
  // owner signs while the price is still down; signing after a recovery could revert.
  await dipAndWait(mover, bigDip, big.card.id, async (ask) => {
    const { approvals } = await api<{ approvals: { id: string; scheduleId: string | null; card: { id: string } }[] }>("/approvals");
    const pending = approvals.find((a) => a.card.id === big.card.id);
    const scheduleId = pending?.scheduleId ?? null;
    const beforeSign = scheduleId ? await scheduleState(scheduleId) : null;
    step(6, "a larger move creates a scheduled transaction", ask?.verdict === "ask" && Boolean(scheduleId), ask ? `verdict ${ask.verdict}, schedule ${scheduleId ?? "none (fallback path)"}, https://hashscan.io/testnet/schedule/${scheduleId}` : "no decision within 90 s");
    step(6, "it has not run before the owner signs", beforeSign !== null && beforeSign.executedAt === null, beforeSign ? `executed: ${beforeSign.executedAt ?? "no"}` : "no schedule");
    if (!pending) return;
    const signed = await api<{ execution: { path: string; ok: boolean; status: string; txId: string | null } }>(`/approvals/${pending.id}`, "POST", { approved: true });
    step(6, "it runs when the owner signs", signed.execution.ok && signed.execution.path === "scheduled", `path ${signed.execution.path}, ${signed.execution.status}, executed at ${signed.execution.txId}`);
  });
  await pause(big.card.id);
  await sleep(quiet);

  // 7. Ban the token in the Charter: the same card's intent is refused.
  await api("/charter", "POST", { ...runCharter, allowedTokens: [], bannedTokens: [tokenId] });
  const banned = await arm();
  lastCard = banned.card.id;
  await sleep(20_000);
  const refuse = await dipAndWait(mover, trigger + 0.15, banned.card.id);
  step(7, "a banned-token intent is refused", refuse?.verdict === "refuse" && refuse.failedCheck === "token_banned" && refuse.txId === null, refuse ? `verdict ${refuse.verdict}, failed check ${refuse.failedCheck}, no transaction sent` : "no decision within 90 s");
} catch (err) {
  failed++;
  const line = `FAIL  run stopped: ${err instanceof Error ? err.message : String(err)}`;
  console.error(line);
  lines.push(`- ${line}`);
} finally {
  // Leave things as they were: the card paused, the Charter back, the price where it started.
  // A cleanup that fails is a failed run: it must not hide behind a PASS.
  const cleanup = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      failed++;
      const line = `FAIL  cleanup, ${what}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(line);
      lines.push(`- ${line}`);
    }
  };
  if (lastCard) await cleanup("pause the card", () => pause(lastCard!));
  const back = original ?? fallbackCharter;
  if (back) {
    const { allowedTokens, bannedTokens, maxTradeAmount, dailyCapAmount, maxSlippageBps, statement } = back;
    await cleanup("restore the Charter", () => api("/charter", "POST", { allowedTokens, bannedTokens, maxTradeAmount, dailyCapAmount, maxSlippageBps, statement }));
  }
  await cleanup("return the pool price", async () => {
    // The pool is read through the mirror node, which is a few seconds behind the last swap.
    // Reading too early would see the old price and move the pool a second time.
    await sleep(10_000);
    const now = (await getPool(tokenId)).priceHbar;
    const off = (now / startPrice - 1) * 100;
    if (off > 0.05) await mover.dip(off);
    else if (off < -0.05) await mover.restore(startPrice);
  });
  mover.close();
}

if (!existsSync(logPath)) writeFileSync(logPath, "# Gate run (Phase F)\n\nWritten by `scripts/gate-run.ts`. Real Hedera testnet transactions; the price drops are staged by the market-mover account.\n");
const vault = `Vault: AlterVault ${process.env.SMART_WALLET_ID ?? "(SMART_WALLET_ID not set)"} (${process.env.SMART_WALLET_ADDRESS ?? "?"})`;
appendFileSync(logPath, `\n## ${new Date().toISOString()}: ${failed === 0 ? "PASS" : "FAIL"}\n\n${vault}\n\n${lines.join("\n")}\n`);
console.log(failed === 0 ? "\ngate run: PASS" : `\ngate run: FAIL (${failed})`);
process.exit(failed === 0 ? 0 : 1);
