// Playwright walk of the Chat place (spec I) against a local api and `next dev` with the dev signer.
// Only the /api/chat stream is stubbed (the model's words); everything else, including signing, is live.
// Run: PW=<path to playwright> node chat.e2e.mjs <phase>   phases: nokey | flows | live | reduced | shots
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

const { chromium } = await import(process.env.PW ?? "playwright");
const BASE = process.env.BASE ?? "http://localhost:3004";
const OUT = process.env.OUT ?? new URL("../../../../out/shots/c1/", import.meta.url).pathname;
const STATE = process.env.STATE ?? "/tmp/alter-chat-state.json";
const EXE = process.env.CHROMIUM;
const VAULT = process.env.VAULT ?? "0x0000000000000000000000000000000000b33619";
const TOKEN = process.env.TOKEN_ID ?? "0x0000000000000000000000000000000000120f46";
mkdirSync(OUT, { recursive: true });

const phase = process.argv[2] ?? "flows";
const browser = await chromium.launch(EXE ? { executablePath: EXE } : {});
const results = [];
const ok = (name) => {
  results.push(name);
  console.log(`  ✓ ${name}`);
};

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

async function open({ viewport = VIEWPORTS.desktop, theme = "light", reducedMotion = "no-preference", signedIn = true } = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion, ...(signedIn ? { storageState: STATE } : {}) });
  await ctx.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  return { ctx, page };
}

async function signIn() {
  const { ctx, page } = await open({ signedIn: false });
  await page.goto(`${BASE}/chat`);
  await page.getByText("Connect your wallet to talk to Alter.").waitFor();
  ok("signed out: calm explanation with Connect wallet");
  await page.getByRole("main").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Sign in" }).click({ timeout: 30_000 });
  // Signing in swaps the place to the conversation, which takes the tray with it.
  await page.getByRole("textbox", { name: "Message Alter" }).waitFor({ timeout: 30_000 });
  ok("signed in: the conversation replaces the explanation");
  await ctx.storageState({ path: STATE });
  await ctx.close();
}

const sse = (events) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
const words = (text) => text.split(/(?<= )/).map((delta) => ["text", { delta }]);

const RULE = "Buy SAUCE when it drops 8% in a day, 2 ETH, at most twice a week";
const CARD = {
  status: "ok",
  card: {
    sourceText: RULE,
    conditions: { priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 100 },
    action: { tokenOut: TOKEN, sizeAmount: 2 },
  },
  sentence: "When SAUCE falls 8% or more within 1 day, buy SAUCE with 2 ETH, at most once every 3.5 days.",
  tokenSymbol: "SAUCE",
  assumptions: ["You gave no exposure limit, so the card does not stop at any share of the wallet."],
};
const teach = sse([
  ["tool", { name: "step", payload: { tool: "compile_card", label: "Writing the card" } }],
  ["tool", { name: "card_preview", payload: CARD }],
  ...words(
    "Here is your card: it buys 2 ETH of SAUCE after an 8% drop in a day, at most twice a week. I assumed no exposure limit. Nothing is saved until you arm it.",
  ),
  ["done", { stopReason: "end_turn" }],
]);
const ask = sse([
  ["tool", { name: "step", payload: { tool: "read_decisions", label: "Reading your decisions" } }],
  [
    "tool",
    {
      name: "answer_sources",
      payload: [
        { ref: "decision:41", kind: "decision", id: "41", url: "https://basescan.io/testnet/topic/0x0000000000000000000000000000000000000005", label: "Refused · 4 Dec 14:02" },
        { ref: "charter:v3", kind: "charter", id: "3", url: "/charter", label: "Charter v3" },
      ],
    },
  ],
  ...words(
    "Your SAUCE card did fire yesterday, but the buy was refused [[decision:41]]: 3 ETH is over your per-trade limit of 2 ETH [[charter:v3]]. Raise the limit or lower the card's size and it will go through next time.",
  ),
  ["done", { stopReason: "end_turn" }],
]);
const pauseCall = (paused) => ({
  contractId: VAULT,
  fn: "setPaused",
  args: [paused],
  gas: 60000,
  label: paused ? "Pause your vault: the agent cannot trade until you resume it" : "Resume your vault: the agent can trade again",
});
const command = (paused) =>
  sse([
    ["tool", { name: "step", payload: { tool: "prepare_command", label: "Preparing it for your wallet" } }],
    [
      "tool",
      {
        name: "command",
        payload: { kind: paused ? "pause_agent" : "resume_agent", summary: paused ? "Pause your vault" : "Resume your vault", calls: [pauseCall(paused)] },
      },
    ],
    ...words(
      paused ? "Review it below and sign in your wallet. Until then nothing changes." : "Review it below and sign in your wallet to let the agent trade again.",
    ),
    ["done", { stopReason: "end_turn" }],
  ]);

/** Stubs only /api/chat: GET says the model is ready, POST answers from `script` in order. */
async function stubChat(page, script) {
  const queue = [...script];
  const seen = [];
  await page.route("**/api/chat", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ready: true } });
    seen.push(route.request().postDataJSON());
    const body = queue.shift();
    if (!body) return route.fulfill({ status: 500, json: { error: "stub ran out" } });
    if (typeof body === "object") return route.fulfill(body);
    return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" }, body });
  });
  return seen;
}

async function send(page, text) {
  const box = page.getByRole("textbox", { name: "Message Alter" });
  await box.fill(text);
  await box.press("Enter");
}

async function phaseNoKey() {
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    for (const theme of ["light", "dark"]) {
      const { ctx, page } = await open({ viewport, theme });
      await page.goto(`${BASE}/chat`);
      await page.getByText("Chat needs a model key on this server.").waitFor();
      assert.equal(await page.getByRole("textbox", { name: "Message Alter" }).isDisabled(), true);
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${OUT}no-key-${vp}-${theme}.png` });
      await ctx.close();
    }
  }
  ok("no model key: plain state, composer disabled (live api)");
  const { ctx, page } = await open({ signedIn: false, viewport: VIEWPORTS.desktop });
  await page.goto(`${BASE}/chat`);
  await page.getByText("Connect your wallet to talk to Alter.").waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}signed-out-desktop-light.png` });
  await ctx.close();
}

async function phaseFlows({ viewport = VIEWPORTS.desktop, theme = "light", reducedMotion = "no-preference", shot = null } = {}) {
  const { ctx, page } = await open({ viewport, theme, reducedMotion });
  const seen = await stubChat(page, [teach, ask, command(true)]);
  await page.goto(`${BASE}/chat`);
  await page
    .getByRole("button", { name: "New chat" })
    .click({ timeout: 3000 })
    .catch(() => {});
  const starters = page.getByRole("list", { name: "Try asking" }).getByRole("button");
  await starters.first().waitFor();
  assert.equal(await starters.count(), 3);
  ok("three starter prompts");
  if (shot) await page.screenshot({ path: `${OUT}empty-${shot}.png` });

  // Teach
  await send(page, RULE);
  const preview = page.getByRole("article", { name: /Draft card/ });
  await preview.waitFor();
  assert.match(await preview.innerText(), /8%/);
  assert.match(await preview.innerText(), /no exposure limit/);
  assert.match(await preview.innerText(), /Nothing is saved until you arm it/);
  await page.getByText("Nothing is saved until you arm it.", { exact: false }).last().waitFor();
  ok("teach: card preview with numbers and assumptions");
  await preview.getByRole("button", { name: "Arm card" }).click();
  const tray = page.getByRole("dialog");
  await tray.getByText("Arm this card").waitFor();
  if (shot) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}arm-tray-${shot}.png` });
  }
  await tray.getByRole("button", { name: "Close" }).click();
  await tray.waitFor({ state: "detached" });
  ok("teach: Arm card opens the Arm tray; nothing saved on close");

  // Ask with sources
  await send(page, "Why didn't you buy yesterday's dip?");
  const chip = page.getByRole("link", { name: /Refused · 4 Dec 14:02/ });
  await chip.waitFor();
  assert.equal(await chip.getAttribute("href"), "https://basescan.io/testnet/topic/0x0000000000000000000000000000000000000005");
  assert.equal(await page.getByRole("link", { name: /Charter v3/ }).getAttribute("href"), "/charter");
  assert.equal(await page.getByText("[[decision:41]]").count(), 0);
  ok("ask: every number carries a source chip linking to Basescan or the card");
  assert.ok(
    seen[1].messages.some((m) => m.role === "assistant" && /\(Showed a draft card/.test(m.content)),
    "history notes the card",
  );
  ok("history sent as plain text with block notes");

  // Command
  await send(page, "Pause everything");
  const review = page.getByRole("button", { name: "Review: Pause your vault" });
  await review.waitFor();
  await review.click();
  await tray.getByText("setPaused(true)").waitFor();
  assert.match(await tray.innerText(), new RegExp(VAULT.replace(/\./g, "\\.")));
  assert.match(await tray.innerText(), /Paused\s*Yes/);
  assert.match(await tray.innerText(), /Gas limit\s*60,000/);
  ok("command: review tray shows the exact call and values");
  if (shot) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}review-tray-${shot}.png` });
  }
  await tray.getByRole("button", { name: "Close" }).click();
  await tray.waitFor({ state: "detached" });
  if (shot) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}conversation-${shot}.png` });
    await page.screenshot({ path: `${OUT}conversation-full-${shot}.png`, fullPage: true });
  }

  // History survives a reload
  await page.reload();
  await page.getByRole("article", { name: /Draft card/ }).waitFor();
  await page.getByRole("link", { name: /Refused · 4 Dec 14:02/ }).waitFor();
  ok("history survives a reload");
  await ctx.close();
}

async function phaseLive() {
  const { ctx, page } = await open();
  await stubChat(page, [command(true), command(false)]);
  await page.goto(`${BASE}/chat`);
  await page
    .getByRole("button", { name: "New chat" })
    .click({ timeout: 3000 })
    .catch(() => {});
  const txs = [];
  for (const [ask, summary] of [
    ["Pause everything", "Pause your vault"],
    ["Resume it", "Resume your vault"],
  ]) {
    await send(page, ask);
    await page.getByRole("button", { name: `Review: ${summary}` }).click();
    const tray = page.getByRole("dialog");
    await tray.getByRole("button", { name: "Sign in wallet" }).click();
    await tray.getByText("Signed", { exact: true }).waitFor({ timeout: 90_000 });
    const href = await tray
      .getByRole("link", { name: /View on Basescan/ })
      .first()
      .getAttribute("href");
    const toast = page.getByRole("status").filter({ hasText: summary.startsWith("Pause") ? "Pause your vault" : "Resume your vault" });
    await toast.first().waitFor();
    txs.push(href);
    await tray.getByRole("button", { name: "Done" }).click();
    await tray.waitFor({ state: "detached" });
    await page.getByRole("button", { name: `${summary}: done` }).waitFor();
  }
  console.log(`      ${txs.join("\n      ")}`);
  // The api reads the new state a few seconds after the block.
  let paused = true;
  for (let i = 0; i < 15 && paused; i++) {
    await page.waitForTimeout(2000);
    await page.evaluate(() => fetch("/api/wallet/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    paused = (await page.evaluate(() => fetch("/api/wallet").then((r) => r.json()))).wallet.paused;
  }
  assert.equal(paused, false);
  ok(`live: setPaused(true) then setPaused(false) signed by the dev signer\n      ${txs.join("\n      ")}`);
  await ctx.close();
  return txs;
}

/** No stubs at all: the real model answers through the api. Costs a few model turns. */
async function phaseReal() {
  const { ctx, page } = await open();
  await page.goto(`${BASE}/chat`);
  await page.getByRole("textbox", { name: "Message Alter" }).waitFor();
  await page
    .getByRole("button", { name: "New chat" })
    .click({ timeout: 3000 })
    .catch(() => {});
  const answered = async () => {
    await page
      .getByRole("button", { name: "Stop answering" })
      .waitFor({ timeout: 10_000 })
      .catch(() => {});
    await page.getByRole("button", { name: "Stop answering" }).waitFor({ state: "detached", timeout: 180_000 });
  };
  const lastAnswer = () => page.locator("[aria-busy]").last().innerText();
  // REAL_FLOWS=ask runs one paid turn instead of all four.
  const flows = (process.env.REAL_FLOWS ?? "teach,ask,command").split(",");

  if (flows.includes("teach")) {
    await send(page, RULE);
    await answered();
    const card = page.getByRole("article", { name: /Draft card/ });
    console.log("      teach →", (await lastAnswer()).replace(/\s+/g, " ").slice(0, 400));
    assert.ok((await card.count()) > 0, "the live model drafted a card");
    ok("real: teach drafted a card preview");
  }

  if (flows.includes("ask")) {
    await send(page, "Why didn't the agent buy anything in the last day?");
    await answered();
    console.log("      ask →", (await lastAnswer()).replace(/\s+/g, " ").slice(0, 600));
    ok("real: ask answered");
    await page.screenshot({ path: `${OUT}real-ask-desktop-light.png` });
  }

  if (flows.includes("command")) {
    const txs = [];
    for (const [ask, summary] of [
      ["Pause my vault", "Pause your vault"],
      ["Now resume it", "Resume your vault"],
    ]) {
      await send(page, ask);
      await answered();
      console.log(`      ${ask} →`, (await lastAnswer()).replace(/\s+/g, " ").slice(0, 300));
      await page.getByRole("button", { name: `Review: ${summary}` }).click();
      const tray = page.getByRole("dialog");
      await tray.getByText(/setPaused\((true|false)\)/).waitFor();
      await tray.getByRole("button", { name: "Sign in wallet" }).click();
      await tray.getByText("Signed", { exact: true }).waitFor({ timeout: 90_000 });
      txs.push(
        await tray
          .getByRole("link", { name: /View on Basescan/ })
          .first()
          .getAttribute("href"),
      );
      await tray.getByRole("button", { name: "Done" }).click();
      await tray.waitFor({ state: "detached" });
    }
    console.log(`      ${txs.join("\n      ")}`);
    ok("real: command prepared by the model, reviewed and signed (pause, then resume)");
    await page.screenshot({ path: `${OUT}real-conversation-full-desktop-light.png`, fullPage: true });
  }
  await ctx.close();
}

async function phaseShots() {
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    for (const theme of ["light", "dark"]) await phaseFlows({ viewport, theme, shot: `${vp}-${theme}` });
  }
}

try {
  if (phase === "signin") await signIn();
  if (phase === "nokey") await phaseNoKey();
  if (phase === "flows") await phaseFlows();
  if (phase === "reduced") {
    await phaseFlows({ reducedMotion: "reduce", shot: "desktop-light-reduced" });
    ok("reduced motion run");
  }
  if (phase === "live") await phaseLive();
  if (phase === "shots") await phaseShots();
  if (phase === "real") await phaseReal();
  console.log(`${phase}: ${results.length} checks passed`);
} finally {
  await browser.close();
}
