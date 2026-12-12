import { expect } from "@playwright/test";
import type { Ctx } from "../ctx";
import { bodyText, copyCheck, go } from "./util";

export async function activity(c: Ctx) {
  const page = c.page;
  await c.step("Activity: filters All/Allowed/Asked/Refused and Basescan links", async () => {
    await go(c, "/activity", 4000);
    await c.shot("h01-activity");
    const log = page.getByTestId("activity-log");
    const counts: Record<string, number> = {};
    for (const f of ["All", "Allowed", "Asked", "Refused"]) {
      await page.getByRole("radio", { name: f, exact: true }).click();
      await page.waitForTimeout(600);
      counts[f] = (await log.locator("li").count().catch(() => 0));
      await c.shot(`h02-filter-${f}`);
    }
    c.note(`rows per filter: ${JSON.stringify(counts)}`);
    await page.getByRole("radio", { name: "All", exact: true }).click();
    await page.waitForTimeout(500);
    const links = page.getByRole("link", { name: /Trade on Basescan|Rejected trade/ });
    const n = await links.count();
    c.note(`basescan links: ${n}`);
    for (let i = 0; i < n; i++) {
      const href = await links.nth(i).getAttribute("href");
      expect(href, "tx href").toMatch(/^https:\/\/sepolia\.basescan\.org\/tx\/0x[0-9a-f]{64}$/);
    }
    const bad = await copyCheck(c);
    if (bad.length) c.ui(`copy: ${bad.slice(0, 5).join(" || ")}`);
    const t = await bodyText(c);
    c.note(t.slice(0, 500));
  });
  await c.step("Dashboard recent trades + View all link", async () => {
    await go(c, "/dashboard", 3500);
    await c.shot("h03-dashboard-after-trades");
    await page.getByRole("link", { name: "View all" }).first().click();
    await expect(page).toHaveURL(/\/activity/);
  });
  await c.step("Agent console page renders", async () => {
    await go(c, "/agent", 4000);
    await c.shot("h04-agent-console");
    const bad = await copyCheck(c);
    if (bad.length) c.ui(`copy: ${bad.slice(0, 5).join(" || ")}`);
  });
}
