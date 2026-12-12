import { expect, type Locator } from "@playwright/test";
import type { Ctx } from "../ctx";
import { BASE } from "../ctx";

export const dlg = (c: Ctx) => c.page.locator("dialog[open]");

/** From the review step on: press the Sign / Save pill and wait for the done heading. */
export async function signAndWait(c: Ctx, done: string | RegExp, shotName?: string) {
  const d = dlg(c);
  const btn = d.getByRole("button", { name: /^(Sign|Save|Sign \d+ calls|Sign the rest)$/ }).last();
  await expect(btn).toBeEnabled({ timeout: 60_000 });
  if (shotName) await c.shot(`${shotName}-review`);
  await btn.click();
  await expect(d.getByRole("heading", { name: done })).toBeVisible({ timeout: 180_000 });
  if (shotName) await c.shot(`${shotName}-done`);
}

export async function closeTray(c: Ctx) {
  const d = dlg(c);
  const done = d.getByRole("button", { name: "Done" });
  if (await done.count()) await done.first().click();
  else await c.page.keyboard.press("Escape");
  try {
    await expect(dlg(c)).toHaveCount(0, { timeout: 6000 });
  } catch {
    c.ui("tray still open after Done; Escape was needed");
    await c.page.keyboard.press("Escape");
    await expect(dlg(c)).toHaveCount(0);
  }
}

export async function go(c: Ctx, path: string, settle = 2500) {
  await c.page.goto(BASE + path);
  await c.page.waitForTimeout(settle);
}

export async function holdPill(c: Ctx, target: Locator, ms = 1800) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await c.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await c.page.mouse.down();
  await c.page.waitForTimeout(ms);
  await c.page.mouse.up();
}

/** All visible copy on the page, one line. */
export const bodyText = async (c: Ctx) => (await c.page.locator("body").innerText()).replace(/\s+/g, " ");

/** Flags user-visible copy rules: "token" (outside disclaimers), Hedera wording. Returns the offending snippets. */
export async function copyCheck(c: Ctx): Promise<string[]> {
  const t = await bodyText(c);
  const bad: string[] = [];
  for (const m of t.matchAll(/.{0,40}\b(tokens?|hedera|hbar)\b.{0,40}/gi)) bad.push(m[0]);
  return bad;
}
