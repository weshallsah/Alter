import type { Ctx } from "../ctx";
import { newPage, BASE } from "../ctx";

const PAGES = ["/dashboard", "/habits", "/charter", "/approvals", "/activity", "/agent"];

/** A phone-sized pass over every page: horizontal overflow, text cut off and small touch targets. */
export async function mobile(c: Ctx, signedIn: boolean) {
  const old = c.page;
  const oldCtx = c.context;
  // Signed out needs its own cookies; signed in reuses the context that holds the session.
  const own = signedIn ? null : await c.context.browser()!.newContext({ viewport: { width: 390, height: 844 } });
  if (own) c.context = own;
  const m = await newPage(c, { eligible: true, viewport: { width: 390, height: 844 } });
  c.page = m;
  if (signedIn) {
    await c.step("Mobile: sign in", async () => {
      await m.goto(BASE + "/dashboard");
      await m.waitForTimeout(3000);
      if (await m.getByText("Vault value").count()) { await c.shot("k00-mobile-already-signed-in"); return "already signed in (restored)"; }
      await m.locator("main").getByRole("button", { name: "Connect wallet" }).first().click();
      const d = m.locator("dialog[open]");
      await d.getByRole("button", { name: "Continue" }).click();
      await d.getByRole("button", { name: "Sign in" }).click();
      await m.getByText("Vault value").waitFor({ timeout: 60_000 });
      await c.shot("k00-mobile-signed-in");
    });
  }
  for (const p of PAGES) {
    await c.step(`Mobile ${signedIn ? "signed-in" : "signed-out"} ${p}`, async () => {
      await m.goto(BASE + p);
      await m.waitForTimeout(3500);
      await c.shot(`k1-${signedIn ? "in" : "out"}${p.replace("/", "-")}`);
      const r = await m.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const out: string[] = [];
        if (document.documentElement.scrollWidth > vw + 1) {
          const wide: string[] = [];
          for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
            const b = el.getBoundingClientRect();
            if (b.right > vw + 1 && b.width > 0) wide.push(`${el.tagName}.${String(el.className).slice(0, 40)} right=${Math.round(b.right)} w=${Math.round(b.width)}`);
          }
          out.push(`page scrolls sideways: scrollWidth ${document.documentElement.scrollWidth} > ${vw}; widest: ${wide.slice(0, 4).join(" | ")} scrollX-able=${(() => { window.scrollTo(200, 0); const x = window.scrollX; window.scrollTo(0, 0); return x; })()}`);
        }
        const small: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("a,button,[role=button],[role=radio],[role=switch],[role=checkbox],input,select"))) {
          const b = el.getBoundingClientRect();
          if (b.width === 0 || b.height === 0) continue;
          const st = getComputedStyle(el);
          if (st.visibility === "hidden" || st.display === "none") continue;
          if (b.right > vw + 1 || b.left < -1) out.push(`off-screen ${el.tagName} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" [${Math.round(b.left)}..${Math.round(b.right)}]`);
          if ((b.height < 40 || b.width < 40) && !(el.tagName === "A" && el.closest("p,li,span,div")?.textContent !== el.textContent && b.height >= 18 && st.display === "inline")) small.push(`${el.tagName} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}" ${Math.round(b.width)}x${Math.round(b.height)}`);
        }
        const clipped: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("h1,h2,h3,p,span,button,a,li"))) {
          const st = getComputedStyle(el);
          if (el.scrollWidth > el.clientWidth + 2 && (st.overflow === "hidden" || st.textOverflow === "ellipsis") && st.textOverflow !== "ellipsis" && el.clientWidth > 0) clipped.push(`${el.tagName} "${(el.textContent || "").trim().slice(0, 30)}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        return { out, small: small.slice(0, 12), clipped: clipped.slice(0, 8) };
      });
      for (const o of r.out) c.ui(`mobile ${p}: ${o}`);
      for (const o of r.clipped) c.ui(`mobile ${p}: clipped ${o}`);
      if (r.small.length) c.note(`${p} small targets (<40px): ${r.small.join("; ")}`);
      if (r.small.length) c.ui(`mobile ${p}: small touch targets: ${r.small.slice(0, 6).join("; ")}`);
    });
  }
  if (signedIn) {
    await c.step("Mobile: chat sheet, deposit tray", async () => {
      await m.goto(BASE + "/dashboard");
      await m.waitForTimeout(3000);
      await m.getByRole("button", { name: /Chat with Alter/ }).click();
      await m.waitForTimeout(1500);
      await c.shot("k2-chat-sheet");
      await m.keyboard.press("Escape");
      await m.waitForTimeout(600);
      await m.getByRole("button", { name: "Deposit", exact: true }).click();
      await m.waitForTimeout(1200);
      await c.shot("k3-deposit-tray");
      await m.keyboard.press("Escape");
    });
  }
  await m.close();
  if (own) await own.close();
  c.context = oldCtx;
  c.page = old;
}
