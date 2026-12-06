import { expect, test, type Locator, type Page } from "@playwright/test";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// Sell cards, the token picker, the Habits layout, the vault upgrade and a sale waiting for a signature, against
// e2e/mock.mjs: the api, mirror node and wallet are mocked, so nothing reaches Hedera.

async function open(page: Page, baseURL: string | undefined, o: Parameters<typeof createState>[0] = {}) {
  const state = createState(o);
  const errors = watchConsole(page);
  await mock(page, state, baseURL!);
  if (state.signed) await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  return { state, errors };
}

const dialog = (page: Page) => page.locator("dialog[open]");

async function hold(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1600);
  await page.mouse.up();
}

function clean(errors: string[]) {
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Eight cards, so Your cards is much taller than the account bar beside it. */
const manyCards = () => {
  const base = F.cards()[0]!;
  return Array.from({ length: 8 }, (_, i) => ({ ...base, id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}` }));
};

test("12. habits: no gap beside a long Your cards list", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { cards: manyCards() });
  await page.goto("/habits");
  await page.getByPlaceholder("0.0.1234").fill("0.0.11722872");
  await page.getByRole("button", { name: "Read history" }).click();
  const list = page.getByTestId("habit-list");
  await expect(list).toBeVisible();

  const bar = (await page.getByRole("heading", { name: "Read an account" }).boundingBox())!;
  const cardsHead = (await page.getByRole("heading", { name: "Your cards" }).boundingBox())!;
  const listBox = (await list.boundingBox())!;
  const cardsColumn = (await page.getByRole("heading", { name: "Your cards" }).locator("xpath=ancestor::div[contains(@class,'lg:col-start-3')]").boundingBox())!;
  // Your cards runs down the right; the habits start under the account bar, beside it, not below it.
  expect(cardsHead.x).toBeGreaterThan(listBox.x + listBox.width - 1);
  expect(listBox.y).toBeLessThan(cardsColumn.y + cardsColumn.height);
  expect(listBox.y - bar.y).toBeLessThan(500);
  await page.screenshot({ path: "test-results/habits-layout.png", fullPage: true });
  clean(errors);
});

test("13. make your own card: pick a token, see its pool, make a sell card", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { vaultExtra: { canSell: false } });
  await page.goto("/habits");
  await page.getByRole("button", { name: "Make your own card" }).click();
  const tile = page.getByTestId("make-card");
  await expect(tile).toBeVisible();

  // SAUCE to start, then a listed token by its pill.
  const tokens = tile.getByRole("radiogroup", { name: "Token" });
  await expect(tokens.getByRole("radio", { name: /SAUCE/ })).toHaveAttribute("aria-checked", "true");
  await tokens.getByRole("radio", { name: /USDC/ }).click();
  await expect(tile.getByTestId("token-pool")).toHaveText("USD Coin · 130,081 HBAR in its SaucerSwap pool");
  await expect(tile.getByTestId("made-sentence")).toContainText("When USDC falls 0.5% or more within 1 minute, buy USDC with 2 HBAR");

  // Any token by ID: a small pool warns, a token with no pool can't be armed.
  await tokens.getByRole("radio", { name: "Other" }).click();
  const id = tile.getByPlaceholder("0.0.1183558");
  await id.fill("0.0.777");
  await expect(tile.getByTestId("token-pool")).toHaveText(
    "Small pool: 998 HBAR. A 2 HBAR buy fills about 0.2% under the current price, so your slippage limit may refuse some trades.",
  );
  await expect(tile.getByTestId("made-sentence")).toContainText("When TIE falls");
  await expect(tile.getByTestId("arm-trigger")).toBeEnabled();
  await id.fill(F.NO_POOL);
  await expect(tile.getByTestId("token-pool")).toHaveText(`SaucerSwap has no HBAR pool for NOPE (${F.NO_POOL}), so Alter can't trade it.`);
  await expect(tile.getByTestId("arm-trigger")).toBeDisabled();

  // Sell: a rise and a share of the holding; a vault from before selling is told to upgrade first.
  await tokens.getByRole("radio", { name: /SAUCE/ }).click();
  await tile.getByRole("radiogroup", { name: "Buy or sell" }).getByRole("radio", { name: "Sell" }).click();
  await expect(tile.getByTestId("vault-cant-sell")).toContainText("Upgrade it on the Dashboard");
  await expect(tile.getByTestId("made-sentence")).toContainText("When SAUCE rises 1% or more within 1 minute, sell 25% of the SAUCE held");
  await expect(tile.getByTestId("token-pool")).toHaveText("Sauce · 76,281 HBAR in its SaucerSwap pool");
  await tile.screenshot({ path: "test-results/make-card-sell.png" });
  clean(errors);
});

test("14. upgrade a vault made before selling, moving everything across", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { vaultExtra: { canSell: false } });
  await page.goto("/dashboard");
  await expect(page.getByText("This vault was made before selling existed, so it can only buy.")).toBeVisible();
  await page.getByRole("button", { name: "Upgrade your vault to sell" }).click();

  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Upgrade your vault" })).toBeVisible();
  await d.getByRole("button", { name: "Make the new vault" }).click();
  await expect(d.getByRole("heading", { name: "Move into your new vault" })).toBeVisible();
  for (const step of ["Take 3 HBAR out of your old vault", "Put 3 HBAR into your new vault", "Take 2 SAUCE out of your old vault", "Put 2 SAUCE into your new vault"]) {
    await expect(d.getByText(step)).toBeVisible();
  }
  await d.screenshot({ path: "test-results/upgrade-review.png" });
  await d.getByRole("button", { name: "Sign 5 calls" }).click();
  await expect(d.getByRole("heading", { name: "Moved" })).toBeVisible({ timeout: 30_000 });

  expect(state.signed_txs).toHaveLength(5);
  expect(state.posts.map((p) => p.path)).toEqual(expect.arrayContaining(["/vault/upgrade", "/vault/upgrade/done"]));
  await d.getByRole("button", { name: "Done" }).click();
  // The new vault can sell, so the offer is gone.
  await expect(page.getByRole("button", { name: "Upgrade your vault to sell" })).toHaveCount(0);
  clean(errors);
});

test("15. approvals: a sale is checked against its ownerSell schedule, then signed", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { approvals: [F.sellApproval("s1", 4)], schedule: F.SCHED_SELL });
  await page.goto("/approvals");
  const ask = page.locator('[data-approval="s1"]');
  await expect(ask.getByText("Sell SAUCE", { exact: true })).toBeVisible();
  await expect(ask.getByText("2 SAUCE, for about this much")).toBeVisible();
  const pill = ask.getByRole("button", { name: /Hold to sign/ });
  await expect(pill).toBeEnabled();
  await ask.screenshot({ path: "test-results/approval-sell.png" });
  await hold(page, pill);
  await expect(page.getByText("The SAUCE sell is signed")).toBeVisible();
  clean(errors);
});

test("16. approvals: a sale whose schedule is a buy can't be signed", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { approvals: [F.sellApproval("s2", 4)], schedule: F.SCHED });
  await page.goto("/approvals");
  const ask = page.locator('[data-approval="s2"]');
  await expect(ask.getByText("It is not an ownerSell call.")).toBeVisible();
  await expect(ask.getByRole("button", { name: /Hold to sign/ })).toBeDisabled();
  clean(errors);
});

test("17. your cards: buys and sells are grouped and marked, on Habits and on the dashboard", async ({ page, baseURL }) => {
  const [buy, paused] = F.cards();
  const sell = {
    ...buy!,
    id: "44444444-4444-4444-8444-444444444444",
    sentence: "When SAUCE rises 4% or more within 60 minutes, sell 25% of the SAUCE held.",
    conditions: { priceChangePct: 4, windowMin: 60, minMinutesSinceLastTrade: 60, maxExposurePct: 0 },
    action: { side: "sell", tokenOut: F.SAUCE, sellPct: 25 },
  };
  // Given out of order: the list still shows buys first.
  const { errors } = await open(page, baseURL, { cards: [sell, buy!, paused!] });

  for (const [path, shot] of [
    ["/habits", "your-cards-habits"],
    ["/dashboard", "your-cards-dashboard"],
  ] as const) {
    await page.goto(path);
    const tile = page.getByTestId("your-cards");
    await expect(tile.getByTestId("cards-heading-buy")).toHaveText("Buy cards · 2");
    await expect(tile.getByTestId("cards-heading-sell")).toHaveText("Sell cards · 1");
    const rows = tile.getByTestId("card-row");
    await expect(rows).toHaveCount(3);
    expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-side")))).toEqual(["buy", "buy", "sell"]);
    await expect(rows.nth(0)).toContainText("Buys");
    await expect(rows.nth(1)).toContainText("Paused");
    await expect(rows.nth(2)).toContainText("Sells");
    // The headings sit above their own rows.
    const buyHead = (await tile.getByTestId("cards-heading-buy").boundingBox())!;
    const sellHead = (await tile.getByTestId("cards-heading-sell").boundingBox())!;
    const lastBuy = (await rows.nth(1).boundingBox())!;
    const firstSell = (await rows.nth(2).boundingBox())!;
    expect(buyHead.y).toBeLessThan((await rows.nth(0).boundingBox())!.y);
    expect(sellHead.y).toBeGreaterThan(lastBuy.y);
    expect(sellHead.y).toBeLessThan(firstSell.y);
    await tile.scrollIntoViewIfNeeded();
    await tile.screenshot({ path: `test-results/${shot}.png` });
  }
  clean(errors);
});
