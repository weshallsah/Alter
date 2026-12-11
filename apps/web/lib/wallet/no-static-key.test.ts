import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SKIP = new Set(["node_modules", ".next", "out", "test-results", "dist"]);

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|mjs|js|json)$/.test(name) && !/no-static-key\.test\.ts$/.test(name)) yield p;
  }
}

describe("apps/web carries no static owner key", () => {
  const files = [...sources(root)];
  it("scans the app", () => expect(files.length).toBeGreaterThan(50));
  it("no module reads OWNER_KEY or DEV_SIGNER_KEY, and no dev signer or WalletConnect remains", () => {
    const hits = files.flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return /OWNER_KEY|DEV_SIGNER|dev-signer|createDevBackend|walletconnect|@reown/i.test(text) ? [relative(root, f)] : [];
    });
    expect(hits).toEqual([]);
  });
  it("signs with window.ethereum only: no private key helpers in app code", () => {
    const hits = files.filter((f) => !/\.test\.tsx?$/.test(f) && /privateKeyToAccount|generatePrivateKey/.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(hits).toEqual([]);
  });
});
