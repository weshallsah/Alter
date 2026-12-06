import { expect, test, type Page } from "@playwright/test";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// "Suggested by Alter" on the dashboard, against e2e/mock.mjs: nothing reaches Hedera or SaucerSwap.

async function open(page: Page, baseURL: string | undefined, o: Parameters<typeof createState>[0] = {}) {
  const state = createState(o);
  const errors = watchConsole(page);
  await mock(page, state, baseURL!);
  if (state.signed) await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  return { state, errors };
}

test("with nothing to suggest, the tile says when Alter last looked", async ({ page, baseURL }) => {
  await open(page, baseURL);
  await page.goto("/dashboard");
  const tile = page.getByTestId("suggestions");
  await expect(tile).toBeVisible();
  await expect(tile.getByTestId("suggestions-empty")).toContainText("Nothing to suggest right now");
  await expect(tile.getByTestId("suggestion")).toHaveCount(0);
});

test("a suggestion shows its rule and evidence; Dismiss removes it", async ({ page, baseURL }) => {
  const { state } = await open(page, baseURL, { suggestions: F.suggestions() });
  await page.goto("/dashboard");
  const tile = page.getByTestId("suggestions");
  const row = tile.getByTestId("suggestion");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("When SAUCE falls 5% or more within 240 minutes, buy SAUCE with 1 HBAR");
  await expect(row).toContainText("Right 7 of 8 times in 30 days · median 2.4% higher 24 h later");
  await expect(tile).toContainText("Found in past prices, not a forecast.");
  await tile.scrollIntoViewIfNeeded();
  await tile.screenshot({ path: "test-results/suggestions-tile.png" });

  await row.getByRole("button", { name: /^Dismiss suggestion/ }).click();
  await expect(tile.getByTestId("suggestion")).toHaveCount(0);
  await expect(tile.getByTestId("suggestions-empty")).toBeVisible();
  expect(state.suggestions).toEqual([]);
});

test("Accept opens the Arm tray, arms the card, and it joins Your cards", async ({ page, baseURL }) => {
  const { state } = await open(page, baseURL, { suggestions: F.suggestions(), cards: [] });
  await page.goto("/dashboard");
  const tile = page.getByTestId("suggestions");
  await expect(page.getByTestId("your-cards")).toContainText("No cards armed");

  await tile.getByTestId("arm-trigger").click();
  const tray = page.locator("dialog[open]");
  await expect(tray.getByText("Accept this suggestion")).toBeVisible();
  await expect(tray).toContainText("When SAUCE falls 5% or more within 240 minutes");
  await expect(tray).toContainText("It is not a forecast");
  await tray.screenshot({ path: "test-results/suggestions-accept-tray.png" });
  await tray.getByRole("button", { name: "Accept and arm" }).click();

  // The tray ends on its armed step; the card is a normal card from here on.
  await expect(tray.getByRole("button", { name: "Done" })).toBeVisible();
  await tray.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("your-cards")).toContainText("When SAUCE falls 5% or more within 240 minutes");
  await expect(tile.getByTestId("arm-trigger")).toContainText("Armed");
  await expect(tile.getByRole("button", { name: /^Dismiss suggestion/ })).toHaveCount(0);
  expect(state.suggestions).toEqual([]);
  expect(state.cards.map((c: { status: string }) => c.status)).toEqual(["armed"]);
});

test("a token with no shipped logo gets its logo from the list", async ({ page, baseURL }) => {
  const HBARX = "0.0.2231533";
  const logo = "https://d1grbdlekdv9wn.cloudfront.net/icons/tokens/0.0.2231533.png";
  const [s] = F.suggestions();
  await open(page, baseURL, {
    icons: { [HBARX]: logo },
    suggestions: [{ ...s, tokenId: HBARX, tokenSymbol: "HBARX", action: { tokenOut: HBARX, sizeAmount: 1 }, sentence: "When HBARX falls 5% or more within 240 minutes, buy HBARX with 1 HBAR." }],
  });
  // The logo itself is served by the test, so the page never reaches the CDN.
  await page.route(logo, (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#39f"/></svg>' }));
  await page.goto("/dashboard");
  const row = page.getByTestId("suggestions").getByTestId("suggestion");
  await expect(row.getByTestId("token-icon")).toHaveAttribute("src", logo);
});
