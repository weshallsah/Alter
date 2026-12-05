import { expect, test, type Locator, type Page } from "@playwright/test";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// The whole owner journey against e2e/mock.mjs: the api, mirror node and wallet are mocked, so nothing reaches Hedera.

async function open(page: Page, baseURL: string | undefined, o: Parameters<typeof createState>[0] = {}) {
  const state = createState(o);
  const errors = watchConsole(page);
  await mock(page, state, baseURL!);
  // A returning owner: the dev wallet restores without the connect tray.
  if (state.signed) await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  return { state, errors };
}

const dialog = (page: Page) => page.locator("dialog[open]");
const art = (scope: Page | Locator, name: string) => scope.locator(`img[data-illustration="${name}"]`).first();

/** Press and hold a hold-to-confirm pill until it fills. */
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

test("1. sign in with the wallet", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { signed: false, signDelay: 300 });
  await page.goto("/dashboard");
  await expect(art(page.locator("main"), "welcome")).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Connect wallet" }).first().click();

  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Connect wallet" })).toBeVisible();
  await expect(art(d, "welcome")).toBeVisible();
  await d.getByRole("button", { name: "Continue" }).click();

  await expect(d.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(art(d, "wallet-wait")).toBeVisible();
  await d.getByRole("button", { name: "Sign in" }).click();

  // Signing in swaps the signed-out hero for the dashboard, so its tray goes with it.
  await expect(page.getByRole("heading", { name: "Waits for you" })).toBeVisible();
  expect(state.signed).toBe(true);
  expect(state.posts.map((p) => p.path)).toEqual(expect.arrayContaining(["/auth/nonce", "/auth/verify"]));
  await expect(page.getByRole("heading", { name: "Waits for you" })).toBeVisible();
  clean(errors);
});

test("2. dashboard", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Waits for you" })).toBeVisible();
  await expect(art(page, "ask")).toBeVisible();
  await expect(page.getByText("Recent trades")).toBeVisible();
  await expect(page.getByTestId("your-cards")).toBeVisible();

  await page.getByRole("link", { name: "View all" }).click();
  await expect(page).toHaveURL(/\/activity/);
  await expect(page.getByTestId("activity-log")).toBeVisible();
  await expect(page.getByRole("link", { name: /Proof on HashScan/ }).first()).toBeVisible();
  clean(errors);
});

test("3. deposit: review, waiting, success", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { signDelay: 1500 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Deposit", exact: true }).click();

  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Deposit" })).toBeVisible();
  await expect(art(d, "deposit")).toBeVisible();
  await d.getByLabel("Amount to deposit").fill("2");
  await d.getByRole("button", { name: "Review" }).click();

  await expect(d.getByRole("heading", { name: "Review deposit" })).toBeVisible();
  await expect(art(d, "deposit")).toBeVisible();
  await d
    .getByRole("button", { name: /Sign|Deposit|Confirm/ })
    .last()
    .click();

  await expect(d.getByText("Confirm in HashPack")).toBeVisible();
  await expect(art(d, "wallet-wait")).toBeVisible();
  await expect(d.getByText("Sending to Hedera")).toBeVisible();
  await expect(art(d, "sending")).toBeVisible();

  await expect(d.getByText("2 HBAR is in your vault.")).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  clean(errors);
});

test("4. withdraw", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();

  const d = dialog(page);
  await expect(art(d, "withdraw")).toBeVisible();
  await d.getByRole("textbox").first().fill("1");
  await d.getByRole("button", { name: "Review" }).click();
  await expect(d.getByRole("heading", { name: "Review withdrawal" })).toBeVisible();
  await expect(art(d, "withdraw")).toBeVisible();
  await d
    .getByRole("button", { name: /Sign|Withdraw|Confirm/ })
    .last()
    .click();

  await expect(d.getByText("1 HBAR is back in your account.")).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  clean(errors);
});

test("5. habits: read, arm, armed", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL);
  await page.goto("/habits");
  await expect(page.getByRole("heading", { name: "Read an account" })).toBeVisible();
  await expect(art(page, "habits-read")).toBeVisible();
  await page.getByPlaceholder("0.0.1234").fill("0.0.11722872");
  await page.getByRole("button", { name: "Read history" }).click();

  await page.getByRole("button", { name: "Replay" }).first().click();
  await page.getByTestId("arm-trigger").click();

  const d = dialog(page);
  await expect(art(d, "card-armed")).toBeVisible();
  await d.getByRole("button", { name: "Arm card" }).click();

  await expect(d.getByRole("heading", { name: "Allow SAUCE" })).toBeVisible();
  await d.getByRole("button", { name: "Sign" }).click();
  await expect(d.getByRole("heading", { name: "SAUCE card armed" })).toBeVisible();
  await expect(art(d, "card-armed")).toBeVisible();
  expect(state.posts.some((p) => /\/cards\/.+\/confirm/.test(p.path))).toBe(true);
  clean(errors);
});

test("6. approvals: sign one, decline one", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { approvals: [F.approval("a1", 6), F.approval("a2", 3)] });
  await page.goto("/approvals");

  const first = page.locator('[data-approval="a1"]');
  const holdPill = first.getByRole("button", { name: /Hold to sign/ });
  await expect(holdPill).toBeEnabled();
  await hold(page, holdPill);
  await expect(first.getByText("Confirm in HashPack")).toBeVisible();
  await expect(art(first, "wallet-wait")).toBeVisible();
  await expect(page.getByText("The SAUCE buy is signed")).toBeVisible();
  await expect(art(page, "success")).toBeVisible();

  await page.locator('[data-approval="a2"]').getByRole("button", { name: "Decline" }).click();
  await expect(page.locator('[data-approval="a2"]')).toHaveCount(0);
  // Once the signed one leaves too, the empty state shows.
  await page.reload();
  await expect(page.getByText("Nothing waits for you.")).toBeVisible();
  await expect(art(page, "ask")).toBeVisible();
  expect(state.posts.filter((p) => p.path.startsWith("/approvals/")).map((p) => p.body)).toEqual([{ approved: true, txId: state.signed_txs[0] }, { approved: false }]);
  clean(errors);
});

test("7. charter: edit and save", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL);
  await page.goto("/charter");
  await expect(art(page, "charter")).toBeVisible();
  await page.getByRole("button", { name: "Edit per-trade limit" }).click();

  const d = dialog(page);
  await expect(art(d, "charter")).toBeVisible();
  await d.getByRole("textbox").first().fill("0.8");
  await d.getByRole("button", { name: "Review" }).click();
  await expect(d.getByRole("heading", { name: "Review change" })).toBeVisible();
  await d
    .getByRole("button", { name: /Sign|Save|Confirm/ })
    .last()
    .click();

  await expect(d.getByText("Your per-trade limit is updated.")).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.charter.maxTradeAmount).toBe(0.8);
  clean(errors);
});

test("8. chat: an answer with its sources, then a command, reviewed and signed", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { chat: [F.CHAT_ASK, F.CHAT_COMMAND] });
  await page.goto("/chat");
  await expect(art(page, "chat")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Message Alter").fill("Why did my SAUCE card not buy?");
  await page.getByRole("button", { name: "Send" }).click();
  // Sources read as words in the sentence, with one quiet line under the answer.
  await expect(page.getByRole("link", { name: "4 Dec at 14:02" })).toHaveAttribute("href", /hashscan/);
  await expect(page.getByRole("link", { name: "your Charter" })).toHaveAttribute("href", "/charter");
  await expect(page.getByText("From decision #41 · Charter v3")).toBeVisible();
  await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();

  await page.getByLabel("Message Alter").fill("Deposit 1 HBAR");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("your wallet signs once")).toBeVisible();

  await page.getByRole("button", { name: "Review: Deposit 1 HBAR into your vault" }).click();
  const d = dialog(page);
  await expect(art(d, "deposit")).toBeVisible();
  await d
    .getByRole("button", { name: /Sign|Deposit|Confirm/ })
    .last()
    .click();
  await expect(d.getByRole("heading", { name: "Signed" })).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  await d.getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toHaveCount(0);

  // Escape closes the popover and the focus goes back to the launcher.
  const chat = page.getByRole("dialog", { name: "Alter" });
  const launcher = page.getByRole("button", { name: /Chat with Alter/ });
  await page.keyboard.press("Escape");
  await expect(chat).toBeHidden();
  await expect(launcher).toBeFocused();

  // The conversation carries on across pages; opening puts the focus in the composer.
  await page.getByRole("link", { name: "Habits" }).first().click();
  await expect(page).toHaveURL(/\/habits/);
  await launcher.click();
  await expect(chat).toBeVisible();
  await expect(page.getByLabel("Message Alter")).toBeFocused();
  await expect(chat.getByText("Here is the deposit.", { exact: false })).toBeVisible();
  await chat.getByRole("button", { name: "Close chat" }).click();
  await expect(launcher).toBeFocused();
  clean(errors);
});

test("10. the top bar has no Chat tab; the launcher shows when signed in", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, {});
  await page.goto("/dashboard");
  const tabs = page.getByRole("navigation", { name: "Places" }).first();
  await expect(tabs.getByRole("link", { name: "Dashboard" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Charter" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Chat" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Chat with Alter/ })).toBeVisible();
  clean(errors);
});

test("11. signed out there is no chat launcher", async ({ page, baseURL }) => {
  const { errors } = await open(page, baseURL, { signed: false });
  await page.goto("/dashboard");
  await expect(page.getByRole("navigation", { name: "Places" }).first().getByRole("link", { name: "Dashboard" })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole("button", { name: /Chat with Alter/ })).toHaveCount(0);
  clean(errors);
});

test("9. revoke the agent key", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Revoke agent key" }).click();

  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Revoke the agent" })).toBeVisible();
  await expect(art(d, "revoke-key")).toBeVisible();
  const pill = d.getByRole("button", { name: /Hold to revoke/ });
  await expect(pill).toBeEnabled();
  await hold(page, pill);

  await expect(d.getByText("Nothing can trade from your vault now.")).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.wallet.agent).toBeNull();
  clean(errors);
});
