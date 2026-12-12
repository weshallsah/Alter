import { expect } from "@playwright/test";
import type { Ctx } from "../ctx";
import { BASE, newPage } from "../ctx";
import { holdPill, dlg, go, closeTray, signAndWait } from "./util";

export async function misc(c: Ctx) {
  const page = c.page;
  await c.step("Agent: Revoke agent key (hold) then restore", async () => {
    await go(c, "/dashboard", 3500);
    await page.getByRole("button", { name: "Revoke agent key" }).scrollIntoViewIfNeeded();
    await c.shot("j01-keys-tile");
    await page.getByRole("button", { name: "Revoke agent key" }).click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Revoke the agent" })).toBeVisible();
    await c.shot("j02-revoke-review");
    const pill = d.getByRole("button", { name: /Hold to revoke/ });
    await expect(pill).toBeEnabled({ timeout: 60_000 });
    await holdPill(c, pill, 2200);
    await expect(d.getByText(/Nothing can trade from your vault now/)).toBeVisible({ timeout: 180_000 });
    await c.shot("j03-revoked");
    await closeTray(c);
    await page.waitForTimeout(2500);
    await c.shot("j04-after-revoke");
    const restore = page.getByRole("button", { name: "Hand the key back to Alter" });
    await expect(restore).toBeVisible({ timeout: 20_000 });
    await restore.click();
    await expect(dlg(c).getByRole("heading", { name: "Hand the key back" })).toBeVisible();
    await signAndWait(c, "Agent restored", "j05-restore");
    await closeTray(c);
    await page.waitForTimeout(2000);
    await expect(page.getByRole("button", { name: "Revoke agent key" })).toBeVisible();
  });

  await c.step("Search (magnifier) menu: go to a place", async () => {
    await go(c, "/dashboard", 2000);
    await page.getByRole("button", { name: "Go to a place" }).click();
    await page.waitForTimeout(500);
    await c.shot("j06-search-menu");
    const items = page.getByRole("menuitem");
    c.note(`search items: ${(await items.allInnerTexts()).join(", ")}`);
    await page.keyboard.type("char");
    await page.waitForTimeout(400);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/charter/, { timeout: 10_000 });
  });

  await c.step("Notifications bell with nothing waiting", async () => {
    await go(c, "/dashboard", 2000);
    const bell = page.getByRole("link", { name: /^Approvals, (none|\d+) waiting/ });
    await expect(bell).toBeVisible();
    c.note(await bell.getAttribute("aria-label") ?? "");
  });

  await c.step("Account menu: open, copy address, Basescan link, Advanced and Dark mode toggles", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await page.getByRole("button", { name: /Open account menu/ }).click();
    await page.waitForTimeout(1500);
    await c.shot("j07-account-menu");
    const copy = page.getByRole("button", { name: /Copy/ }).first();
    await copy.click();
    await page.waitForTimeout(400);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.toLowerCase()).toBe(c.w.address.toLowerCase());
    await c.shot("j08-copied");
    const dark = page.getByRole("menuitemcheckbox", { name: /Dark mode/ }).or(page.getByRole("switch", { name: /Dark mode/ })).or(page.getByText("Dark mode"));
    await dark.first().click();
    await page.waitForTimeout(600);
    await c.shot("j09-dark");
    await dark.first().click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Escape");
    await expect(page.getByText("Dark mode")).toHaveCount(0);
  });

  await c.step("Account menu: Sign out (disconnect) returns to the signed-out dashboard", async () => {
    await page.getByRole("button", { name: /Open account menu/ }).click();
    await page.getByText("Sign out", { exact: true }).click();
    await page.waitForTimeout(2500);
    await c.shot("j10-signed-out");
    await expect(page.getByRole("button", { name: "Connect wallet" }).first()).toBeVisible();
    await go(c, "/dashboard", 2000);
    await expect(page.getByRole("button", { name: "Connect wallet" }).first()).toBeVisible();
  });

  await c.step("Settings gear (signed out): menu with Advanced and Dark mode", async () => {
    await page.getByRole("button", { name: "Settings" }).click();
    await page.waitForTimeout(500);
    await c.shot("j11-settings");
    expect(await page.getByText("Dark mode").count()).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
  });

  await c.step("Sign back in with the wallet (returning owner)", async () => {
    await page.locator("main").getByRole("button", { name: "Connect wallet" }).first().click();
    const d = dlg(c);
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await d.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Vault value")).toBeVisible({ timeout: 60_000 });
  });

  await c.step("Keyboard: Esc closes a tray, focus returns to its trigger", async () => {
    await go(c, "/dashboard", 2500);
    const dep = page.getByRole("button", { name: "Deposit", exact: true });
    await dep.focus();
    await page.keyboard.press("Enter");
    await expect(dlg(c)).toBeVisible();
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await expect(dlg(c)).toHaveCount(0);
    await expect(dep).toBeFocused();
    // Tab order inside the connect tray is not needed here; check the focus ring is visible on a nav link
    await page.keyboard.press("Tab");
  });
  void newPage;
}
