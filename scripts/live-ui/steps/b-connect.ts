import { expect } from "@playwright/test";
import { BASE, newPage, type Ctx } from "../ctx";

export const dlg = (c: Ctx) => c.page.locator("dialog[open]");

export async function connectAndDeploy(c: Ctx) {
  c.page = await newPage(c, { eligible: true });
  const page = c.page;
  await c.step("Connect wallet picker (wallet list, WalletConnect row disabled)", async () => {
    await page.goto(BASE + "/dashboard");
    await page.locator("main").getByRole("button", { name: "Connect wallet" }).first().click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Connect wallet" })).toBeVisible();
    await page.waitForTimeout(800);
    await c.shot("b01-picker");
    const rows = d.getByRole("radio");
    const names = await rows.allInnerTexts();
    c.note(`wallet rows: ${JSON.stringify(names.map((n) => n.replace(/\s+/g, " ")))}`);
    expect(names.some((n) => /Live Test Wallet/.test(n))).toBe(true);
    const wc = d.locator('[data-choice="walletconnect"]');
    if (await wc.count()) {
      c.note(`WalletConnect row: ${(await wc.innerText()).replace(/\s+/g, " ")}`);
    } else c.ui("no WalletConnect row in the picker");
  });

  await c.step("Sign in (EIP-191 message, sign, signed-in state)", async () => {
    const d = dlg(c);
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.waitForTimeout(600);
    await c.shot("b02-signin");
    const msg = await d.getByLabel(/Message to sign/).getAttribute("aria-label");
    expect(msg).toContain(c.w.address.toLowerCase().slice(0, 6));
    await d.getByRole("button", { name: "Sign in" }).click();
    // Signing in swaps the signed-out hero for the dashboard, so the tray goes with it.
    await expect(page.getByRole("button", { name: "Deploy your vault" }).first()).toBeVisible({ timeout: 60_000 });
    await c.shot("b03-signed-in");
    await expect(dlg(c)).toHaveCount(0);
    const me = await page.evaluate(async () => (await fetch("/api/me", { credentials: "include" })).status);
    expect(me).toBe(200);
  });

  await c.step("Dashboard with no vault: Deploy your vault button", async () => {
    await page.goto(BASE + "/dashboard");
    await page.waitForTimeout(2000);
    await c.shot("b04-no-vault");
    const btns = page.getByRole("button", { name: "Deploy your vault" });
    expect(await btns.count()).toBeGreaterThan(0);
    c.note(`'Deploy your vault' buttons: ${await btns.count()}`);
  });

  await c.step("Vault setup tray: explain, limits, deploy tx, deposit", async () => {
    await page.getByRole("button", { name: "Deploy your vault" }).last().click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Set up your vault" })).toBeVisible();
    await page.waitForTimeout(700);
    await c.shot("b05-setup-explain");
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByRole("heading", { name: "Set your limits" })).toBeVisible();
    await page.waitForTimeout(500);
    await c.shot("b06-setup-limits");
    // validation: empty / zero / daily below per-trade
    const per = d.locator('input[name="perTrade"]'), day = d.locator('input[name="daily"]');
    await per.fill("0"); await day.fill("0");
    await d.getByRole("button", { name: "Deploy vault" }).click();
    await page.waitForTimeout(500);
    await c.shot("b07-limits-invalid");
    c.note(`invalid-limits text: ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
    await per.fill("0.0002"); await day.fill("0.002");
    await d.getByRole("button", { name: "Deploy vault" }).click();
    await expect(d.getByRole("heading", { name: "Vault deployed" })).toBeVisible({ timeout: 120_000 });
    await c.shot("b08-vault-deployed");
    await d.getByRole("button", { name: "Continue" }).click();
    await expect(d.getByRole("heading", { name: "Fund your vault" })).toBeVisible();
    await page.waitForTimeout(500);
    await c.shot("b09-fund");
    await d.locator('input[name="deposit"]').fill("0.0016");
    await d.getByRole("button", { name: "Sign deposit" }).click();
    await expect(d.getByRole("heading", { name: "Your vault is ready" })).toBeVisible({ timeout: 120_000 });
    await c.shot("b10-vault-ready");
    await d.getByRole("button", { name: "Done" }).click();
    await expect(dlg(c)).toHaveCount(0);
  });
}
