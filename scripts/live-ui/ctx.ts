// Shared context of the live run: one browser page that lives through every step, the fake wallet, the result book and the console/network watcher.
import { mkdirSync, writeFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { installWallet, type Throwaway } from "./wallet";

export const SHOTS = "C:/Users/visha/AppData/Local/Temp/live-shots";
export const BASE = "http://localhost:3000";

export interface Result { feature: string; status: "PASS" | "FAIL"; note: string }
export interface Issue { where: string; kind: "console" | "network" | "ui"; text: string }

export interface Ctx {
  w: Throwaway;
  context: BrowserContext;
  page: Page;
  results: Result[];
  issues: Issue[];
  current: string;
  /** Runs one feature check; a failure is recorded and the run goes on. */
  step(feature: string, fn: () => Promise<string | void>): Promise<void>;
  shot(name: string): Promise<void>;
  note(text: string): void;
  /** A UI/UX finding that is not a thrown failure. */
  ui(text: string): void;
  save(): void;
}

export async function newPage(c: Ctx, opts: { eligible: boolean; viewport?: { width: number; height: number }; wallet?: boolean }): Promise<Page> {
  const page = await c.context.newPage();
  if (opts.viewport) await page.setViewportSize(opts.viewport);
  if (opts.wallet !== false) await installWallet(page, c.w);
  if (opts.eligible) await page.addInitScript(() => { try { if (!localStorage.getItem("alter.eligibility.v1")) localStorage.setItem("alter.eligibility.v1", new Date().toISOString()); } catch { /* ignore */ } });
  watch(c, page);
  return page;
}

function watch(c: Ctx, page: Page) {
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") {
      const t = m.text();
      if (/Download the React DevTools|Fast Refresh/.test(t)) return;
      c.issues.push({ where: c.current, kind: "console", text: `${m.type()}: ${t.slice(0, 300)} @ ${page.url()}` });
    }
  });
  page.on("pageerror", (e) => c.issues.push({ where: c.current, kind: "console", text: `pageerror: ${e.message.slice(0, 300)} @ ${page.url()}` }));
  page.on("response", (r) => {
    const s = r.status();
    if (s >= 400) c.issues.push({ where: c.current, kind: "network", text: `${s} ${r.request().method()} ${r.url().slice(0, 160)}` });
  });
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText ?? "";
    if (/ERR_ABORTED/.test(f)) return;
    c.issues.push({ where: c.current, kind: "network", text: `failed ${r.method()} ${r.url().slice(0, 160)} ${f}` });
  });
}

export function createCtx(context: BrowserContext, w: Throwaway): Ctx {
  mkdirSync(SHOTS, { recursive: true });
  const c: Ctx = {
    w, context, page: undefined as unknown as Page, results: [], issues: [], current: "setup",
    async step(feature, fn) {
      c.current = feature;
      const t0 = Date.now();
      try {
        const note = (await fn()) ?? "";
        c.results.push({ feature, status: "PASS", note });
        console.log(`PASS  ${feature} (${Date.now() - t0}ms) ${note}`);
      } catch (e) {
        const msg = (e as Error).message.split("\n").slice(0, 4).join(" | ").slice(0, 600);
        c.results.push({ feature, status: "FAIL", note: msg });
        console.log(`FAIL  ${feature}: ${msg}`);
        try { await c.shot(`FAIL-${feature}`); } catch { /* ignore */ }
      }
      c.save();
    },
    async shot(name) {
      const f = `${SHOTS}/${name.replace(/[^a-z0-9._-]+/gi, "_").slice(0, 80)}.png`;
      await c.page.screenshot({ path: f });
    },
    note(text) { console.log(`NOTE  ${text}`); },
    ui(text) { c.issues.push({ where: c.current, kind: "ui", text }); console.log(`UI    ${c.current}: ${text}`); },
    save() { writeFileSync(`${SHOTS}/results.json`, JSON.stringify({ results: c.results, issues: c.issues }, null, 1)); },
  };
  return c;
}
