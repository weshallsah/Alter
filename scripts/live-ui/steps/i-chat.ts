import { expect } from "@playwright/test";
import type { Ctx } from "../ctx";
import { closeTray, dlg, go, signAndWait } from "./util";

export async function chat(c: Ctx) {
  const page = c.page;
  const panel = () => page.getByRole("dialog", { name: "Alter" });
  const send = async (text: string) => {
    await page.getByLabel("Message Alter").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };
  const idle = async (timeout = 120_000) => expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout });

  await c.step("Chat: launcher opens, greeting and suggested questions", async () => {
    await go(c, "/dashboard", 2500);
    await page.getByRole("button", { name: /Chat with Alter/ }).click();
    await expect(panel()).toBeVisible();
    await page.waitForTimeout(1500);
    await c.shot("i01-chat-open");
    const t = (await panel().innerText()).replace(/\s+/g, " ");
    c.note(`panel: ${t.slice(0, 400)}`);
    const starters = panel().getByRole("list", { name: "Try asking" }).getByRole("button");
    expect(await starters.count()).toBeGreaterThan(0);
    await expect(page.getByLabel("Message Alter")).toBeFocused();
  });

  await c.step("Chat: a suggested question gets an answer (LLM)", async () => {
    const starters = panel().getByRole("list", { name: "Try asking" }).getByRole("button");
    const q = (await starters.first().innerText()).trim();
    c.note(`asking: ${q}`);
    await starters.first().click();
    await page.waitForTimeout(3000);
    await c.shot("i02-chat-asking");
    await expect(page.getByRole("button", { name: /Stop answering/ })).toHaveCount(0, { timeout: 150_000 });
    await page.waitForTimeout(800);
    await c.shot("i03-chat-answer");
    const t = (await panel().innerText()).replace(/\s+/g, " ");
    c.note(`answer: ${t.slice(0, 500)}`);
    expect(t.length).toBeGreaterThan(60);
  });

  await c.step("Chat: typed question", async () => {
    await send("How much is in my vault right now?");
    await page.waitForTimeout(2500);
    await expect(page.getByRole("button", { name: /Stop answering/ })).toHaveCount(0, { timeout: 150_000 });
    await c.shot("i04-chat-typed");
    c.note(`reply: ${(await panel().innerText()).replace(/\s+/g, " ").slice(-300)}`);
  });

  await c.step("Chat command: deposit 0.0002 ETH (block, review, sign)", async () => {
    await send("deposit 0.0002 ETH");
    const btn = panel().getByRole("button", { name: /Deposit 0\.0002 ETH/ });
    await expect(btn).toBeVisible({ timeout: 120_000 });
    await c.shot("i05-chat-deposit-block");
    await btn.click();
    await expect(dlg(c).getByRole("heading", { name: /Review|Deposit/ }).first()).toBeVisible();
    await signAndWait(c, /Deposited/, "i06-chat-deposit");
    await closeTray(c);
  });

  await c.step("Chat command: withdraw 0.0001 ETH", async () => {
    await send("withdraw 0.0001 ETH");
    const btn = panel().getByRole("button", { name: /Withdraw 0\.0001 ETH/ });
    await expect(btn).toBeVisible({ timeout: 120_000 });
    await c.shot("i07-chat-withdraw-block");
    await btn.click();
    await signAndWait(c, /Withdrawn/, "i08-chat-withdraw");
    await closeTray(c);
  });

  await c.step("Chat command: buy 0.0004 ETH of tAAPL (over the per-trade limit, owner signs)", async () => {
    await send("buy 0.0004 ETH of tAAPL");
    const block = panel().getByTestId("chat-trade");
    await expect(block).toBeVisible({ timeout: 120_000 });
    await c.shot("i09-chat-buy-block");
    c.note(`trade block: ${(await block.innerText()).replace(/\s+/g, " ").slice(0, 300)}`);
    await block.getByRole("button", { name: /^Buy tAAPL with 0\.0004 ETH/ }).click();
    await signAndWait(c, /./, "i10-chat-buy");
    await closeTray(c);
  });

  await c.step("Chat: make-card block (add a new card)", async () => {
    await send("i want to add a new card: buy tNVDA with 0.0001 ETH when it drops 8% within 3 minutes");
    const block = panel().getByTestId("chat-make-card");
    await expect(block).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(800);
    await c.shot("i11-chat-make-card");
    c.note(`sentence: ${await block.getByTestId("made-sentence").innerText()}`);
  });

  await c.step("Chat: New chat, Esc closes, launcher regains focus", async () => {
    await panel().getByRole("button", { name: "New chat" }).click();
    await page.waitForTimeout(800);
    await c.shot("i12-new-chat");
    await page.keyboard.press("Escape");
    await expect(panel()).toBeHidden();
    await expect(page.getByRole("button", { name: /Chat with Alter/ })).toBeFocused();
  });
}
