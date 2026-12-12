import { expect } from "@playwright/test";
import type { Ctx } from "../ctx";
import { bodyText, closeTray, copyCheck, dlg, go, signAndWait } from "./util";

const SAMPLE = "0x00000000000000000000000000000000005a0c01";

/** Arm tray: "Arm card", then (when the stock still needs allowing) sign, then Done. */
async function armFlow(c: Ctx, shot: string) {
  const d = dlg(c);
  await expect(d).toBeVisible();
  await c.page.waitForTimeout(600);
  await c.shot(`${shot}-arm-1`);
  await d.getByRole("button", { name: "Arm card" }).click();
  const armed = d.getByRole("heading", { name: /card armed/i });
  const allow = d.getByRole("heading", { name: /^Allow / });
  await expect(armed.or(allow)).toBeVisible({ timeout: 120_000 });
  if (await allow.isVisible()) await signAndWait(c, /card armed/i, shot);
  else await c.shot(`${shot}-done`);
  await closeTray(c);
}

async function makeCard(c: Ctx, stocks: string[], o: { drop: string; window: string; size: string }, shot: string) {
  const page = c.page;
  const tile = page.getByTestId("make-card");
  await tile.scrollIntoViewIfNeeded();
  for (const s of ["tAAPL", "tNVDA", "tTSLA"]) {
    const b = tile.getByTestId(`token-${s}`);
    if ((await b.getAttribute("aria-checked")) === "true") await b.click();
  }
  for (const s of stocks) await tile.getByTestId(`token-${s}`).click();
  await tile.locator('input[name="drop"]').fill(o.drop);
  await tile.locator('input[name="window"]').fill(o.window);
  await tile.locator('input[name="size"]').fill(o.size);
  await page.waitForTimeout(800);
  await tile.getByTestId("arm-trigger").first().click();
  await armFlow(c, shot);
  await page.waitForTimeout(1500);
}

export async function habits(c: Ctx) {
  const page = c.page;

  await c.step("Habits page (signed in): address validation and reading an account", async () => {
    await go(c, "/habits", 3000);
    await c.shot("f01-habits");
    const input = page.getByPlaceholder("0x…").first();
    await input.fill("0x123");
    await input.blur();
    await page.waitForTimeout(400);
    await c.shot("f02-habits-bad-address");
    expect(await bodyText(c)).toContain("Type an account address");
    await input.fill(SAMPLE);
    await page.getByRole("button", { name: "Read history" }).click();
    await expect(page.getByText(/No vault trades found|habit/i).first()).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(1500);
    await c.shot("f03-habits-read");
    const heads = await page.locator("h1,h2,h3").allInnerTexts();
    c.note(`headings: ${heads.map((h) => h.replace(/\s+/g, " ")).join(" | ").slice(0, 300)}`);
    if (heads.some((h) => /0x[0-9a-fA-F]{20,}/.test(h))) c.ui("a raw 0x address is used in a heading on /habits");
    c.note(`habit cards for the sample account: ${await page.getByTestId("habit-card").count()}`);
    const bad = await copyCheck(c);
    if (bad.length) c.ui(`copy: ${bad.slice(0, 5).join(" || ")}`);
  });

  await c.step("Habits: read your own vault (no trades yet) and 'Try a sample account' button", async () => {
    await go(c, `/habits?account=${c.w.address.toLowerCase()}`, 6000);
    await c.shot("f07-own-vault");
    c.note((await bodyText(c)).slice(60, 400));
    const sample = page.getByRole("button", { name: "Try a sample account" }).first();
    if (await sample.count()) { await sample.click(); await page.waitForTimeout(4000); await c.shot("f07b-sample-button"); }
  });

  await c.step("Habits: Make your own card form (stocks, logos, multi-select, validation, sell)", async () => {
    await go(c, "/habits", 2500);
    await page.getByRole("button", { name: "Make your own card" }).click();
    const tile = page.getByTestId("make-card");
    await expect(tile).toBeVisible();
    await page.waitForTimeout(1000);
    await tile.scrollIntoViewIfNeeded();
    await c.shot("f08-make-card");
    for (const s of ["tAAPL", "tNVDA", "tTSLA"]) {
      const b = tile.getByTestId(`token-${s}`);
      await expect(b, `stock button ${s}`).toBeVisible();
      expect(await b.locator("img,svg").count(), `${s} logo`).toBeGreaterThan(0);
    }
    expect(await tile.getByPlaceholder("0x…").count(), "no address box when test stocks exist").toBe(0);
    await tile.getByTestId("token-tAAPL").click();
    await expect(tile.getByTestId("token-tAAPL")).toHaveAttribute("aria-checked", "true");
    await tile.getByTestId("token-tNVDA").click();
    await expect(tile.getByTestId("token-tNVDA")).toHaveAttribute("aria-checked", "true");
    await page.waitForTimeout(800);
    await c.shot("f09-make-card-multi");
    await expect(tile.getByTestId("extra-arm-tNVDA")).toBeVisible();
    await tile.getByTestId("token-tNVDA").click();
    await expect(tile.getByTestId("extra-arm-tNVDA")).toHaveCount(0);
    for (const [name, v] of [["drop", "0"], ["drop", "200"], ["size", "-1"], ["window", "0"]] as const) {
      const keep = await tile.locator(`input[name="${name}"]`).inputValue();
      await tile.locator(`input[name="${name}"]`).fill(v);
      await page.waitForTimeout(350);
      const sentence = await tile.getByTestId("made-sentence").innerText();
      const err = (await tile.locator("p.text-refuse").first().innerText()).trim();
      c.note(`${name}=${v} => [${err}] ${sentence.slice(0, 60)}`);
      if (name === "drop" && v === "0") await c.shot("f10-make-card-invalid");
      await tile.locator(`input[name="${name}"]`).fill(keep);
    }
    await tile.getByRole("radio", { name: /sell/i }).click();
    await page.waitForTimeout(600);
    await c.shot("f11-make-card-sell");
    c.note(`sell sentence: ${await tile.getByTestId("made-sentence").innerText()}`);
    await tile.getByRole("radio", { name: /buy/i }).click();
    await page.waitForTimeout(400);
  });

  await c.step("Habits: Search stocks by name (apple, nvidia; non-test stock disabled)", async () => {
    const tile = page.getByTestId("make-card");
    await tile.getByRole("button", { name: "Search stocks" }).click();
    const q = tile.getByLabel("Search stocks by name");
    await expect(q).toBeVisible();
    for (const term of ["apple", "nvidia", "zzzz"]) {
      await q.fill(term);
      await page.waitForTimeout(1200);
      await c.shot(`f12-search-${term}`);
      const txt = (await tile.getByTestId("stock-results").innerText()).replace(/\s+/g, " ");
      c.note(`${term} => ${txt.slice(0, 160) || "(empty)"}`);
    }
    await q.fill("");
    await page.waitForTimeout(1200);
    const buttons = tile.getByTestId("stock-results").getByRole("button");
    const n = await buttons.count();
    let disabled = 0;
    for (let i = 0; i < n; i++) if (await buttons.nth(i).isDisabled()) disabled++;
    c.note(`stock list: ${n} entries, ${disabled} disabled`);
    expect(disabled, "a non-test stock must be disabled").toBeGreaterThan(0);
    await tile.getByRole("button", { name: "Hide search" }).click();
  });

  await c.step("Habits: arm Make-your-own cards (tAAPL and tNVDA, over the per-trade limit; tAAPL deep drop)", async () => {
    // Over the per-trade limit (0.00025), so a fired card asks the owner: this is what the Approvals step needs.
    await makeCard(c, ["tAAPL"], { drop: "2", window: "3", size: "0.0004" }, "f14-card-aapl");
    await makeCard(c, ["tNVDA"], { drop: "2", window: "3", size: "0.0004" }, "f14-card-nvda");
    await makeCard(c, ["tAAPL"], { drop: "9", window: "3", size: "0.0001" }, "f14-card-spare");
    await c.shot("f15-after-arm");
  });

  await c.step("Your cards list: toggle off/on, delete (Keep, then Delete)", async () => {
    await go(c, "/habits", 3500);
    const cards = page.getByTestId("your-cards");
    await cards.scrollIntoViewIfNeeded();
    await c.shot("f16-your-cards");
    const rows = cards.getByTestId("card-row");
    const n = await rows.count();
    c.note(`card rows: ${n}`);
    expect(n).toBe(3);
    const row = () => rows.filter({ hasText: "9%" }).first();
    const sw = () => row().getByRole("switch");
    const before = await sw().getAttribute("aria-checked");
    await sw().click();
    await page.waitForTimeout(3500);
    await c.shot("f17-toggled");
    const after = await sw().getAttribute("aria-checked");
    c.note(`switch ${before} -> ${after}`);
    expect(after).not.toBe(before);
    await sw().click();
    await page.waitForTimeout(3500);
    expect(await sw().getAttribute("aria-checked")).toBe(before);
    await row().getByRole("button", { name: /^Delete card/ }).click();
    await expect(cards.getByText("Delete this card?")).toBeVisible();
    await c.shot("f18-delete-confirm");
    await cards.getByRole("button", { name: "Keep" }).click();
    await expect(cards.getByText("Delete this card?")).toHaveCount(0);
    expect(await rows.count()).toBe(n);
    await row().getByRole("button", { name: /^Delete card/ }).click();
    await cards.getByRole("button", { name: /^Delete (?!card)/ }).click();
    await expect.poll(async () => rows.count(), { timeout: 20_000 }).toBe(n - 1);
    await c.shot("f19-after-delete");
  });
}
