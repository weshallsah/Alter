import { expect, test, type Locator, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// The whole owner journey against e2e/mock.mjs: the api, the chain RPC and the wallet are mocked, so nothing reaches Base Sepolia.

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
  await expect(page.getByRole("link", { name: /Trade on Basescan/ }).first()).toBeVisible();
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

  await expect(d.getByText("Confirm in your wallet")).toBeVisible();
  await expect(art(d, "wallet-wait")).toBeVisible();
  await expect(d.getByText("Sending to Base Sepolia")).toBeVisible();
  await expect(art(d, "sending")).toBeVisible();

  await expect(d.getByText("2 ETH is in your vault.")).toBeVisible();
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

  await expect(d.getByText("1 ETH is back in your account.")).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  clean(errors);
});

test("5. habits: read, arm, armed", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL);
  await page.goto("/habits");
  await expect(page.getByRole("heading", { name: "Read an account" })).toBeVisible();
  await expect(art(page, "habits-read")).toBeVisible();
  await page.getByPlaceholder("0x…").fill("0x0000000000000000000000000000000000b2e078");
  await page.getByRole("button", { name: "Read history" }).click();

  await page.getByRole("button", { name: "Replay" }).first().click();
  await page.getByTestId("arm-trigger").click();

  const d = dialog(page);
  await expect(art(d, "card-armed")).toBeVisible();
  await d.getByRole("button", { name: "Arm card" }).click();

  await expect(d.getByRole("heading", { name: "Allow ACME" })).toBeVisible();
  await d.getByRole("button", { name: "Sign" }).click();
  await expect(d.getByRole("heading", { name: "ACME card armed" })).toBeVisible();
  await expect(art(d, "card-armed")).toBeVisible();
  expect(state.posts.some((p) => /\/cards\/.+\/confirm/.test(p.path))).toBe(true);
  clean(errors);
});

test("6. approvals: sign one, decline one", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { approvals: [F.approval("a1", 6), F.approval("a2", 3)] });
  await page.goto("/approvals");

  const first = page.locator('[data-approval="a1"]');
  const holdPill = first.getByRole("button", { name: /Hold to approve/ });
  await expect(holdPill).toBeEnabled();
  await hold(page, holdPill);
  await expect(first.getByText("Confirm in your wallet")).toBeVisible();
  await expect(art(first, "wallet-wait")).toBeVisible();
  await expect(page.getByText("The ACME buy is approved")).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await page.getByLabel("Message Alter").fill("Why did my ACME card not buy?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // Sources read as words in the sentence; a tap opens their facts in place. Nothing links away.
  const chatPanel = page.getByRole("dialog", { name: "Alter" });
  await expect(chatPanel.getByRole("link")).toHaveCount(0);
  await page.getByRole("button", { name: "4 Dec at 14:02" }).click();
  const detail = page.getByTestId("source-detail");
  await expect(detail.getByText("1 ETH is over the 0.5 ETH limit")).toBeVisible();
  await expect(detail.getByRole("button", { name: `Copy 0x${"29".repeat(32)}` })).toBeVisible();
  await page.getByRole("button", { name: "your Charter" }).click();
  await expect(page.getByRole("region", { name: "Charter v3" }).getByText("0.5 ETH", { exact: true })).toBeVisible();
  await expect(page.getByText("From decision #41 · Charter v3")).toBeVisible();
  await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();

  // A deposit opens a block with the amount already in it; the wallet signs it right there.
  await page.getByLabel("Message Alter").fill("Deposit 1 ETH");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(chatPanel.getByLabel("Amount to deposit")).toHaveValue("1");
  await chatPanel.getByRole("button", { name: "Deposit 1 ETH" }).click();
  const d = dialog(page);
  await expect(art(d, "deposit")).toBeVisible();
  await d.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(d.getByRole("heading", { name: "Deposited" })).toBeVisible();
  await expect(art(d, "success")).toBeVisible();
  expect(state.signed_txs).toHaveLength(1);
  // Inside the chat the transaction is text to copy, not a Basescan link.
  await expect(d.getByRole("link", { name: /Basescan/ })).toHaveCount(0);
  await expect(d.getByRole("button", { name: `Copy ${state.signed_txs[0]}` })).toBeVisible();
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

const SHOTS = fileURLToPath(new URL("../out/shots/chat-agent/", import.meta.url));

/** The chat popover, opened from the launcher. */
async function openChat(page: Page) {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /Chat with Alter/ }).click();
  const chat = page.getByRole("dialog", { name: "Alter" });
  await expect(chat).toBeVisible();
  return chat;
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Message Alter").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

test("12. chat: add new card shows the form, and Arm runs the whole flow in place", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { chat: [F.CHAT_MAKE_CARD] });
  const chat = await openChat(page);
  await ask(page, "i want to add new card");
  const block = chat.getByTestId("chat-make-card");
  await expect(block).toBeVisible();
  await expect(block.getByTestId("made-sentence")).toHaveText(/^When ACME falls 0\.5% or more within 1 minute, buy ACME with 0.0001 ETH, at most once every 5 minutes and only while ACME is under 50% of the wallet.$/);
  await expect(chat.getByText("Here is a card to start from.")).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}make-card-defaults.png`, clip: (await chat.boundingBox())! });
  // Changing a number rewrites the sentence.
  await block.locator('input[name="size"]').fill("3");
  await expect(block.getByTestId("made-sentence")).toHaveText(/buy ACME with 3 ETH/);

  await block.getByTestId("arm-trigger").click();
  const d = dialog(page);
  await d.getByRole("button", { name: "Arm card" }).click();
  await expect(d.getByRole("heading", { name: "Allow ACME" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}make-card-arm-tray.png` });
  await d.getByRole("button", { name: "Sign" }).click();
  await expect(d.getByRole("heading", { name: "ACME card armed" })).toBeVisible();
  await d.getByRole("button", { name: "Done" }).click();
  await expect(block.getByRole("button", { name: "Armed" })).toBeDisabled();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}make-card-armed.png`, clip: (await chat.boundingBox())! });
  const made = state.posts.find((p) => p.path === "/cards" && p.method === "POST");
  expect(made?.body).toMatchObject({ action: { sizeAmount: 3 }, confirmed: true });
  expect(state.posts.some((p) => /\/cards\/.+\/confirm/.test(p.path))).toBe(true);
  clean(errors);
});

test("13. chat: deposit 1 with no vault sets the vault up, then deposits, in one flow", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { noVault: true, chat: [F.CHAT_SETUP], saveDelay: 300 });
  const chat = await openChat(page);
  await ask(page, "deposit 1");
  const block = chat.getByTestId("chat-vault-setup");
  await expect(block.getByText("Set up your vault")).toBeVisible();
  await expect(block.locator('input[name="amount"]')).toHaveValue("1");
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}deposit-no-vault.png`, clip: (await chat.boundingBox())! });

  await block.getByRole("button", { name: "Set up vault" }).click();
  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Set up your vault" })).toBeVisible();
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByRole("heading", { name: "Set your limits" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}deposit-no-vault-limits-tray.png` });
  await d.getByRole("button", { name: "Deploy vault" }).click();
  await expect(d.getByRole("heading", { name: "Vault deployed" })).toBeVisible();
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByRole("heading", { name: "Fund your vault" })).toBeVisible();
  await expect(d.locator('input[name="deposit"]')).toHaveValue("1");
  await d.getByRole("button", { name: "Sign deposit" }).click();
  await expect(d.getByRole("heading", { name: "Your vault is ready" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}deposit-no-vault-done-tray.png` });
  // The owner's wallet deploys the vault itself, then tells the api where it is; the deposit is the second signature.
  expect(state.posts.find((p) => p.path === "/vault/register")?.body).toMatchObject({ vaultAddress: "0x00000000000000000000000000000000000000c1", txHash: state.signed_txs[0] });
  expect(state.signed_txs).toHaveLength(2);
  await d.getByRole("button", { name: "Done" }).click();
  // The vault exists now, so the same block deposits more straight away.
  await expect(chat.getByTestId("chat-funds").getByText("Deposit ETH")).toBeVisible();
  clean(errors);
});

test("14. chat: what can you do is two lines and tappable suggestions", async ({ page, baseURL }) => {
  const { state, errors } = await open(page, baseURL, { chat: [F.CHAT_HELP, F.CHAT_HABITS()] });
  const chat = await openChat(page);
  await ask(page, "What can you do for me?");
  const chips = chat.getByRole("list", { name: "Suggestions" });
  await expect(chips.getByRole("button")).toHaveText(["Find my habits", "Make a card", "Deposit", "Show my vault"]);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}suggestions.png`, clip: (await chat.boundingBox())! });
  await chips.getByRole("button", { name: "Find my habits" }).click();
  await expect(chat.getByText("Find my habits", { exact: true }).first()).toBeVisible();
  await expect(chat.getByTestId("chat-habit")).toHaveCount(1);
  expect(state.chat).toHaveLength(0);
  clean(errors);
});

/** Each block in the chat panel, tall enough to show it whole, for review. */
test("15. chat blocks: one screenshot each", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1900 });
  const { errors } = await open(page, baseURL, {
    chat: [F.CHAT_TEACH, F.CHAT_HABITS(), F.CHAT_HABITS("0x0000000000000000000000000000000000b2e078"), F.CHAT_VAULT, F.CHAT_CHARTER, F.CHAT_APPROVALS, F.CHAT_COMMAND, F.CHAT_WITHDRAW, F.CHAT_ASK],
  });
  const chat = await openChat(page);
  await page.evaluate(() => {
    const el = document.getElementById("alter-chat");
    if (el) Object.assign(el.style, { height: "1780px", maxHeight: "none" });
  });
  const shots: [string, string, string][] = [
    ["Buy ACME when it drops 8% in a day, 2 ETH, at most twice a week", "chat-make-card", "make-card-prefilled"],
    ["Find my habits", "chat-habits", "habits-own"],
    ["What habits does 0x0000000000000000000000000000000000b2e078 have?", "chat-habits", "habits-other-account"],
    ["Show my vault", "chat-vault", "vault"],
    ["What are my limits?", "chat-charter", "charter"],
    ["What waits for me?", "chat-approvals", "approvals"],
    ["Deposit 1 ETH", "chat-funds", "deposit"],
    ["Withdraw", "chat-funds", "withdraw"],
  ];
  for (const [text, testId, name] of shots) {
    const fresh = chat.getByRole("button", { name: "New chat" });
    if (await fresh.isVisible()) await fresh.click();
    await ask(page, text);
    const block = chat.getByTestId(testId).last();
    await expect(block).toBeVisible();
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SHOTS}${name}.png`, clip: (await chat.boundingBox())! });
  }
  await chat.getByRole("button", { name: "New chat" }).click();
  await ask(page, "Why did my ACME card not buy?");
  await page.getByRole("button", { name: "4 Dec at 14:02" }).click();
  await expect(page.getByTestId("source-detail")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}source-detail.png`, clip: (await chat.boundingBox())! });
  clean(errors);
});
