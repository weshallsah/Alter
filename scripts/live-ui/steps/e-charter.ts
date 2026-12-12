import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Ctx } from "../ctx";
import { bodyText, closeTray, copyCheck, dlg, go, signAndWait } from "./util";

export const STOCKS = (JSON.parse(readFileSync(new URL("../../../docs/base/deployed.json", import.meta.url), "utf8")) as { tokens: { symbol: string; address: string; name: string }[] }).tokens;
export const addrOf = (sym: string) => STOCKS.find((t) => t.symbol === sym)!.address.toLowerCase();

export async function charter(c: Ctx) {
  const page = c.page;
  await c.step("Charter page renders (limits, stocks, slippage, trading, note)", async () => {
    await go(c, "/charter", 3500);
    await c.shot("e01-charter");
    const t = await bodyText(c);
    for (const l of ["Per-trade limit", "Daily cap", "Allowed stocks", "Banned stocks", "Max slippage", "Trading", "Your note"]) expect(t, l).toContain(l);
    const bad = await copyCheck(c);
    if (bad.length) c.ui(`copy: ${bad.slice(0, 5).join(" || ")}`);
  });

  const edit = async (aria: string, fill: (d: ReturnType<typeof dlg>) => Promise<void>, done: string | RegExp, shot: string) => {
    await page.getByRole("button", { name: aria }).click();
    const d = dlg(c);
    await expect(d).toBeVisible();
    await c.shot(`${shot}-form`);
    await fill(d);
    await d.getByRole("button", { name: "Review" }).click();
    await expect(d.getByRole("heading", { name: "Review change" })).toBeVisible();
    await signAndWait(c, done, shot);
    await closeTray(c);
  };

  await c.step("Charter: edit per-trade limit (validation + sign)", async () => {
    await page.getByRole("button", { name: "Edit per-trade limit" }).click();
    const d = dlg(c);
    // nothing changed
    await d.getByRole("button", { name: "Review" }).click();
    await page.waitForTimeout(400);
    c.note(`unchanged review => ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
    // above daily cap
    await d.getByRole("textbox").first().fill("5");
    await d.getByRole("button", { name: "Review" }).click();
    await page.waitForTimeout(400);
    await c.shot("e02-limit-invalid");
    c.note(`over cap => ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
    await d.getByRole("textbox").first().fill("0.00025");
    await d.getByRole("button", { name: "Review" }).click();
    await expect(d.getByRole("heading", { name: "Review change" })).toBeVisible();
    await signAndWait(c, "Charter saved", "e03-limit");
    await closeTray(c);
    await expect(page.getByText("0.00025").first()).toBeVisible({ timeout: 20_000 });
  });

  await c.step("Charter: edit daily cap", async () => {
    await edit("Edit daily cap", async (d) => { await d.getByRole("textbox").first().fill("0.003"); }, "Charter saved", "e04-cap");
    await expect(page.getByText("0.003").first()).toBeVisible({ timeout: 20_000 });
  });

  await c.step("Charter: allowed stocks (add tAAPL, tNVDA), banned (tTSLA)", async () => {
    await edit("Edit allowed stocks", async (d) => {
      await c.shot("e05-allowed-form");
      for (const s of ["tAAPL", "tNVDA"]) {
        await d.getByLabel("Stock address to add").fill(addrOf(s));
        await d.getByRole("button", { name: "Add", exact: true }).click();
      }
      await d.getByLabel("Stock address to add").fill("0x123");
      await d.getByRole("button", { name: "Add", exact: true }).click();
      await c.shot("e06-allowed-bad-address");
      await d.getByLabel("Stock address to add").fill("");
    }, "Charter saved", "e07-allowed");
    await edit("Edit banned stocks", async (d) => {
      await d.getByLabel("Stock address to add").fill(addrOf("tTSLA"));
      await d.getByRole("button", { name: "Add", exact: true }).click();
      // the same stock on the other list is refused
    }, "Charter saved", "e08-banned");
    await c.shot("e09-charter-after-stocks");
    const t = await bodyText(c);
    expect(t).toContain("tAAPL");
    expect(t).toContain("tTSLA");
  });

  await c.step("Charter: max slippage", async () => {
    await edit("Edit max slippage", async (d) => { await d.getByRole("textbox").first().fill("12"); }, "Charter saved", "e10-slip");
    await expect(page.getByText("12%").first()).toBeVisible({ timeout: 20_000 });
  });

  await c.step("Charter: note (statement)", async () => {
    await edit("Edit statement", async (d) => { await d.locator("textarea").fill("Live UI test: only small buys of the practice stocks."); }, "Charter saved", "e11-note");
    await expect(page.getByText("Live UI test: only small buys").first()).toBeVisible({ timeout: 20_000 });
  });

  await c.step("Charter: pause then resume trading", async () => {
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const d = dlg(c);
    await expect(d.getByRole("heading", { name: "Pause Alter" })).toBeVisible();
    await signAndWait(c, "Paused", "e12-pause");
    await closeTray(c);
    await expect(page.getByText("Alter is paused").first()).toBeVisible({ timeout: 20_000 });
    await c.shot("e13-paused");
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(dlg(c).getByRole("heading", { name: "Resume Alter" })).toBeVisible();
    await signAndWait(c, "Resumed", "e14-resume");
    await closeTray(c);
    await expect(page.getByText("Alter is trading").first()).toBeVisible({ timeout: 20_000 });
  });
}
