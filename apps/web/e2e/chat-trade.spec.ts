import { expect, test, type Page } from "@playwright/test";
import * as F from "./fixtures.mjs";
import { createState, mock, watchConsole } from "./mock.mjs";

// A trade asked for in the chat: the agent makes it after one tap when it is inside the vault's limits;
// over the per-trade limit the owner signs it. The api, the worker and the wallet are mocked.

async function open(page: Page, baseURL: string | undefined, o: Parameters<typeof createState>[0] = {}) {
  const state = createState(o);
  const errors = watchConsole(page);
  await mock(page, state, baseURL!);
  await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /Chat with Alter/ }).click();
  const chat = page.getByRole("dialog", { name: "Alter" });
  await expect(chat).toBeVisible();
  return { state, errors, chat };
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Message Alter").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

test("chat trade inside the limits: one tap, the agent trades, no wallet signature", async ({ page, baseURL }) => {
  const { state, errors, chat } = await open(page, baseURL, { chat: [F.CHAT_TRADE(1)], wallet: { perTradeLimit: 2 } });
  await ask(page, "Buy 1 ETH of SAUCE");
  const block = chat.getByTestId("chat-trade");
  await expect(block).toBeVisible();
  await expect(block.getByTestId("chat-trade-note")).toHaveText(/one tap, no wallet signature\. About 20 SAUCE, and at least 19\.8 SAUCE or nothing changes\./);
  const confirm = block.getByTestId("chat-trade-confirm");
  await expect(confirm).toHaveAccessibleName("Confirm: buy SAUCE with 1 ETH");
  await confirm.click();
  await expect(block.getByText("Traded by Alter")).toBeVisible();
  // The order went to the api, and the wallet was never asked.
  expect(state.posts.filter((p) => p.path === "/trade/orders").map((p) => p.body)).toEqual([{ side: "buy", tokenId: F.SAUCE, amount: "1" }]);
  expect(state.signed_txs).toEqual([]);
  await expect(page.locator("dialog[open]").getByText(/Confirm in/)).toHaveCount(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("chat trade over the per-trade limit: the block says why and the owner signs", async ({ page, baseURL }) => {
  const { state, errors, chat } = await open(page, baseURL, { chat: [F.CHAT_TRADE(3)], wallet: { perTradeLimit: 2 } });
  await ask(page, "Buy 3 ETH of SAUCE");
  const block = chat.getByTestId("chat-trade");
  await expect(block.getByTestId("chat-trade-note")).toHaveText(`3 ETH is over the agent's per-trade limit of ${state.wallet.perTradeLimit} ETH, so you sign this one.`);
  await expect(block.getByTestId("chat-trade-confirm")).toHaveCount(0);
  await expect(block.getByRole("button", { name: "Buy SAUCE with 3 ETH" })).toBeVisible();
  expect(state.posts.some((p) => p.path === "/trade/orders")).toBe(false);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("chat trade the worker could not make: the reason shows and nothing is marked traded", async ({ page, baseURL }) => {
  const why = "Your vault refused it: the vault's daily cap is used up. Nothing was traded.";
  const { errors, chat } = await open(page, baseURL, { chat: [F.CHAT_TRADE(1)], wallet: { perTradeLimit: 2 }, orderFails: why });
  await ask(page, "Buy 1 ETH of SAUCE");
  const block = chat.getByTestId("chat-trade");
  await block.getByTestId("chat-trade-confirm").click();
  await expect(block.getByTestId("chat-trade-problem")).toHaveText(why);
  await expect(block.getByText("Traded by Alter")).toHaveCount(0);
  await expect(block.getByTestId("chat-trade-confirm")).toBeEnabled();
  expect(errors, errors.join("\n")).toEqual([]);
});
