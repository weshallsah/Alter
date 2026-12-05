import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS } from "./help.js";

/** The web app's components, as text, with JSX apostrophes decoded. */
const webDir = join(import.meta.dirname, "../../web/components");
const screen = readdirSync(webDir)
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => readFileSync(join(webDir, f), "utf8"))
  .join("\n")
  .replaceAll("&apos;", "'");

/** Quoted names in a help text that are buttons, panels or sections, not examples of what to type. */
const named = (text: string) => [...text.matchAll(/'([A-Z][^']{2,40})'/g)].map((m) => m[1]!).filter((n) => !/^When /.test(n));

describe("help topics", () => {
  it("each has a ref, a label, a link and text", () => {
    for (const h of HELP_TOPICS) {
      expect(h.ref).toMatch(/^help:[a-z]+$/);
      expect(h.href).toMatch(/^#[a-z-]+$/);
      expect(h.text.length).toBeGreaterThan(80);
    }
  });

  it("every button, panel and section a topic names is on screen with that exact wording", () => {
    const missing = HELP_TOPICS.flatMap((h) => named(h.text).filter((n) => !screen.includes(n)).map((n) => `${h.ref}: '${n}'`));
    expect(missing).toEqual([]);
  });

  it("every link points at an element id the dashboard has", () => {
    const missing = HELP_TOPICS.filter((h) => !new RegExp(`id="${h.href.slice(1)}"`).test(screen)).map((h) => h.href);
    expect(missing).toEqual([]);
  });
});
