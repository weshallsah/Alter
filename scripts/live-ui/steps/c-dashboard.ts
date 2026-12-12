import { expect } from "@playwright/test";
import type { Ctx } from "../ctx";
import { bodyText, closeTray, copyCheck, dlg, go, signAndWait } from "./util";

export async function dashboard(c: Ctx) {
  const page = c.page;
  await c.step("Dashboard tiles after deploy (vault value, today, daily cap, holdings, trades, decisions, keys)", async () => {
    await go(c, "/dashboard", 4000);
    await c.shot("c01-dashboard");
    const t = await bodyText(c);
    for (const label of ["Vault value", "Today", "Daily cap", "Recent trades", "Decisions", "Keys", "Your cards", "Your vault"]) expect(t, `tile ${label}`).toContain(label);
    c.note(t.slice(0, 700));
    expect(await page.getByText(/^0x[0-9a-fA-F]{40}$/).count(), "raw address headings").toBe(0);
    const bad = await copyCheck(c);
    if (bad.length) c.ui(`copy: ${bad.slice(0, 5).join(" || ")}`);
  });

  await c.step("Dashboard Deposit (review, wallet, success)", async () => {
    await page.getByRole("button", { name: "Deposit", exact: true }).click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Deposit" })).toBeVisible();
    await c.shot("c02-deposit-form");
    // validation first
    await d.getByLabel("Amount to deposit").fill("0");
    await d.getByRole("button", { name: "Review" }).click();
    await page.waitForTimeout(400);
    await c.shot("c03-deposit-invalid");
    c.note(`deposit 0 => ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
    await d.getByLabel("Amount to deposit").fill("0.0003");
    await d.getByRole("button", { name: "Review" }).click();
    await expect(d.getByRole("heading", { name: "Review deposit" })).toBeVisible();
    await signAndWait(c, "Deposited", "c04-deposit");
    await closeTray(c);
  });

  await c.step("Dashboard Withdraw (review, wallet, success)", async () => {
    await page.getByRole("button", { name: "Withdraw", exact: true }).click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Withdraw" }).first()).toBeVisible();
    await c.shot("c05-withdraw-form");
    await d.getByRole("textbox").first().fill("9");
    await d.getByRole("button", { name: "Review" }).click();
    await page.waitForTimeout(500);
    await c.shot("c06-withdraw-too-much");
    c.note(`withdraw 9 => ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
    await d.getByRole("button", { name: /^Withdraw all/ }).click();
    const all = await d.getByRole("textbox").first().inputValue();
    c.note(`Withdraw all fills: ${all}`);
    expect(Number(all)).toBeGreaterThan(0.0015);
    await d.getByRole("textbox").first().fill("0.0002");
    await d.getByRole("button", { name: "Review" }).click();
    await expect(d.getByRole("heading", { name: "Review withdrawal" })).toBeVisible();
    await signAndWait(c, "Withdrawn", "c07-withdraw");
    await closeTray(c);
  });
}
