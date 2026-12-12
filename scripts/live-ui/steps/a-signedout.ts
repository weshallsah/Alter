import { expect } from "@playwright/test";
import { BASE, newPage, type Ctx } from "../ctx";

export const PAGES = ["/dashboard", "/habits", "/charter", "/approvals", "/activity", "/agent"];

export async function signedOut(c: Ctx) {
  // The gate, in a fresh context with no eligibility stored.
  await c.step("Eligibility gate (fresh browser, tick both, Continue)", async () => {
    const page = await newPage(c, { eligible: false });
    c.page = page;
    await page.goto(BASE + "/dashboard");
    const dlg = page.getByRole("dialog", { name: /Before you continue/ });
    await expect(dlg).toBeVisible();
    await c.shot("a01-gate");
    const cont = dlg.getByRole("button", { name: "Continue" });
    await expect(cont).toBeDisabled();
    const boxes = dlg.getByRole("checkbox");
    await boxes.nth(0).check();
    await expect(cont).toBeDisabled();
    await boxes.nth(1).check();
    await expect(cont).toBeEnabled();
    await cont.click();
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => !!localStorage.getItem("alter.eligibility.v1"))).toBe(true);
    await page.reload();
    await expect(page.getByRole("dialog", { name: /Before you continue/ })).toHaveCount(0);
    await c.shot("a02-after-gate");
    await page.close();
  });

  c.page = await newPage(c, { eligible: true });
  for (const p of PAGES) {
    await c.step(`Signed-out page ${p}`, async () => {
      const r = await c.page.goto(BASE + p);
      expect(r?.status()).toBeLessThan(400);
      await c.page.waitForTimeout(1500);
      await c.shot(`a10-signedout${p.replace("/", "-")}`);
      const text = await c.page.locator("body").innerText();
      expect(text).not.toMatch(/hedera|hbar/i);
      return text.replace(/\s+/g, " ").slice(0, 140);
    });
  }
}
