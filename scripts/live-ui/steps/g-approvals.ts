import { expect } from "@playwright/test";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Ctx } from "../ctx";
import { txLog, scan } from "../wallet";
import { bodyText, go, holdPill } from "./util";

const ROOT = new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const deployed = JSON.parse(readFileSync(new URL("../../../docs/base/deployed.json", import.meta.url), "utf8")) as { router: string; weth: string };

/** One swap from the market mover (scripts/market-mover.ts). The mover reads its own key; its output holds no secret. */
export function mover(c: Ctx, pct: string, stock: string): string {
  const out = execSync(`pnpm exec tsx market-mover.ts ${pct} ${stock}`, {
    cwd: `${ROOT}scripts`,
    env: { ...process.env, V2_ROUTER: deployed.router, WETH: deployed.weth, ALTER_ENV: "dev" },
    encoding: "utf8",
    timeout: 240_000,
  });
  for (const m of out.matchAll(/ok (swap [^\s]+ ?-> ?[^\s]+|approve router)\s+(0x[0-9a-f]{64})/g)) txLog.push({ label: `market mover ${pct}% ${stock}: ${m[1]}`, hash: m[2]!, url: scan(m[2]!) });
  c.note(`mover ${pct}% ${stock}: ${out.split("\n").filter((l) => /pool (before|after)/.test(l)).join(" ; ")}`);
  return out;
}

export async function approvals(c: Ctx) {
  const page = c.page;
  await c.step("Approvals: market mover fires the over-limit cards, two asks appear", async () => {
    await go(c, "/approvals", 2500);
    await c.shot("g01-approvals-empty");
    expect(await bodyText(c)).toContain("Nothing waits for you");
    await page.waitForTimeout(15_000); // the worker records a few price points first
    mover(c, "4", "tAAPL");
    mover(c, "4", "tNVDA");
    await page.waitForTimeout(25_000);
    mover(c, "-4", "tAAPL");
    mover(c, "-4", "tNVDA");
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      await page.reload();
      await page.waitForTimeout(3000);
      if ((await page.locator("[data-approval]").count()) >= 2) break;
      await page.waitForTimeout(12_000);
    }
    await c.shot("g02-approvals-two");
    expect(await page.locator("[data-approval]").count()).toBeGreaterThanOrEqual(2);
  });

  await c.step("Notifications bell shows waiting asks", async () => {
    await go(c, "/dashboard", 2500);
    const bell = page.getByRole("link", { name: /^Approvals, \d+ waiting/ });
    await expect(bell).toBeVisible();
    await c.shot("g03-bell-dot");
    await bell.click();
    await expect(page).toHaveURL(/\/approvals/);
    await page.waitForTimeout(2000);
  });

  await c.step("Approvals: Hold to approve (signs, trade runs from the vault)", async () => {
    const first = page.locator("[data-approval]").first();
    const text = (await first.innerText()).replace(/\s+/g, " ");
    c.note(`ask: ${text.slice(0, 200)}`);
    const pill = first.getByRole("button", { name: /Hold to approve/ });
    await expect(pill).toBeEnabled({ timeout: 30_000 });
    // a short tap must not approve
    await pill.scrollIntoViewIfNeeded();
    const box = (await pill.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(250);
    await page.mouse.up();
    await page.waitForTimeout(500);
    expect(await first.getByText(/is approved/).count(), "a quick tap must not approve").toBe(0);
    await holdPill(c, pill, 2200);
    await expect(page.getByText(/is approved/)).toBeVisible({ timeout: 180_000 });
    await c.shot("g04-approved");
  });

  await c.step("Approvals: Decline", async () => {
    const ask = page.locator("[data-approval]").first();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Decline" }).click();
    await expect(page.getByText(/^Declined\./).first()).toBeVisible({ timeout: 20_000 });
    await c.shot("g05-declined");
    await page.reload();
    await page.waitForTimeout(2500);
    await c.shot("g06-approvals-after");
  });
}
