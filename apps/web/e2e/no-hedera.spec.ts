import { expect, test, type Page } from "@playwright/test";
import { createState, mock } from "./mock.mjs";

// Every screen, the chat pop-up (greeting and suggested questions) and one confirm dialog: no visible Hedera-era wording.
const FORBIDDEN = /hedera|hbar|tinybar|saucer|sauce\b|hashscan|hashpack|hashgraph|mirror ?node|\bHCS\b|consensus service|scheduled transaction|whbar|\b0\.0\.\d{3,}\b/i;

async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const attrs = Array.from(document.querySelectorAll<HTMLElement>("[alt],[title],[placeholder],[aria-label]")).flatMap((e) => [e.getAttribute("alt"), e.getAttribute("title"), e.getAttribute("placeholder"), e.getAttribute("aria-label")]);
    return [document.title, document.body.innerText, ...attrs].filter(Boolean).join("\n");
  });
}

async function check(page: Page, where: string) {
  await page.waitForLoadState("networkidle").catch(() => {});
  const text = await visibleText(page);
  const hit = FORBIDDEN.exec(text);
  expect(hit, `${where}: "${hit?.[0]}" in visible text`).toBeNull();
}

test("no Hedera or SaucerSwap wording on any screen, the chat pop-up, or a confirm dialog", async ({ page, baseURL }) => {
  const state = createState({});
  await mock(page, state, baseURL!);
  await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  await page.addInitScript(() => localStorage.setItem("alter.eligibility.v1", "2026-01-01T00:00:00.000Z"));

  for (const path of ["/dashboard", "/habits", "/agent", "/approvals", "/charter", "/activity", "/chat"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    await page.waitForTimeout(800);
    await check(page, path);
  }

  // The chat pop-up: greeting and suggested questions.
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /Chat with Alter/ }).click();
  const chat = page.getByRole("dialog", { name: "Alter" });
  await expect(chat).toBeVisible();
  await page.waitForTimeout(800);
  await check(page, "chat pop-up");
  console.log("CHAT POP-UP TEXT:\n" + (await chat.innerText()).slice(0, 700));

  // One confirm dialog: editing the per-trade limit, up to the review step.
  await page.goto("/charter");
  await page.getByRole("button", { name: "Edit per-trade limit" }).click();
  const d = page.locator("dialog[open]");
  await d.getByRole("textbox").first().fill("0.8");
  await d.getByRole("button", { name: "Review" }).click();
  await expect(d.getByRole("heading", { name: "Review change" })).toBeVisible();
  await check(page, "confirm dialog (review change)");
  console.log("CONFIRM DIALOG TEXT:\n" + (await d.innerText()).slice(0, 500));
});

test("without the eligibility confirmation the gate blocks /dashboard and /chat", async ({ page, baseURL }) => {
  const state = createState({ eligible: false });
  await mock(page, state, baseURL!);
  await page.addInitScript(() => localStorage.setItem("alter.devSigner.connected", "1"));
  for (const path of ["/dashboard", "/chat"]) {
    await page.goto(path);
    const gate = page.getByRole("dialog", { name: "Before you continue" });
    await expect(gate, path).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await expect(page.getByRole("button", { name: /Connect/i })).toHaveCount(0);
  }
});
