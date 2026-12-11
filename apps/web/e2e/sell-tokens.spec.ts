import { expect, test, type Locator, type Page } from "@playwright/test";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// Sell cards, the token picker, the Habits layout, the vault upgrade and a sale waiting for a signature, against
// e2e/mock.mjs: the api, the chain RPC and the wallet are mocked, so nothing reaches Base Sepolia.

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
  await page.getByPlaceholder("0x00000000000000000000000000000000000004d2").fill("0x0000000000000000000000000000000000b2e078");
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

  // Any token by address: it starts on NEXT_PUBLIC_DEFAULT_TOKEN (SAUCE in this run); its pool is read and worded under the field.
  const id = tile.getByPlaceholder("0x…");
  await expect(id).toHaveValue(F.SAUCE);
  await expect(tile.getByTestId("token-pool")).toHaveText("SAUCE · 76,281 ETH in its Uniswap pool");
  await id.fill("0x0000000000000000000000000000000000001549");
  await expect(tile.getByTestId("token-pool")).toHaveText("USDC · 130,081 ETH in its Uniswap pool");
  await expect(tile.getByTestId("made-sentence")).toContainText("When USDC falls 0.5% or more within 1 minute, buy USDC with 0.0001 ETH");

  // A small pool warns, a token with no pool can't be armed.
  await id.fill("0x0000000000000000000000000000000000000309");
  await expect(tile.getByTestId("token-pool")).toContainText("Small pool: 0.002 ETH. A 0.0001 ETH buy fills about");
  await expect(tile.getByTestId("made-sentence")).toContainText("When TIE falls");
  await expect(tile.getByTestId("arm-trigger")).toBeEnabled();
  await id.fill(F.NO_POOL);
  await expect(tile.getByTestId("token-pool")).toHaveText(`Uniswap has no ETH pool for NOPE (${F.NO_POOL}), so Alter can't trade it.`);
  await expect(tile.getByTestId("arm-trigger")).toBeDisabled();

  // Sell: a rise and a share of the holding; a vault from before selling is told to upgrade first.
  await id.fill(F.SAUCE);
  await tile.getByRole("radiogroup", { name: "Buy or sell" }).getByRole("radio", { name: "Sell" }).click();
  await expect(tile.getByTestId("vault-cant-sell")).toContainText("Upgrade it on the Dashboard");
  await expect(tile.getByTestId("made-sentence")).toContainText("When SAUCE rises 1% or more within 1 minute, sell 25% of the SAUCE held");
  await expect(tile.getByTestId("token-pool")).toHaveText("SAUCE · 76,281 ETH in its Uniswap pool");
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
  for (const step of ["Take 3 ETH out of your old vault", "Put 3 ETH into your new vault", "Take 2 SAUCE out of your old vault", "Put 2 SAUCE into your new vault"]) {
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

test("15. approvals: a sale shows its exact ownerSell, then the owner wallet sends it", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { approvals: [F.sellApproval("s1", 4)] });
  await page.goto("/approvals");
  const ask = page.locator('[data-approval="s1"]');
  await expect(ask.getByText("Sell SAUCE", { exact: true })).toBeVisible();
  await expect(ask.getByText("2 SAUCE, for about this much")).toBeVisible();
  await expect(ask.getByText("The exact call your wallet sends")).toBeVisible();
  const pill = ask.getByRole("button", { name: /Hold to approve/ });
  await expect(pill).toBeEnabled();
  await ask.screenshot({ path: "test-results/approval-sell.png" });
  await hold(page, pill);
  await expect(page.getByText("The SAUCE sell is approved")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  expect(state.posts.filter((p) => p.path === "/approvals/s1").map((p) => p.body)).toEqual([{ approved: true, txId: state.signed_txs[0] }]);
  clean(errors);
});

test("16. approvals: an ask past its 30 minutes is expired and can't be approved", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { approvals: [F.sellApproval("s2", 40)] });
  await page.goto("/approvals");
  const ask = page.locator('[data-approval="s2"]');
  await expect(ask.getByText("Expired")).toBeVisible();
  await expect(ask.getByRole("button", { name: /Hold to approve/ })).toBeDisabled();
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
