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
    else if (/\.(ts|tsx|mjs|js|json)$/.test(name) && !/no-static-key\.test\.ts$|no-hedera\.spec\.ts$/.test(name)) yield p;
  }
}

describe("apps/web carries no static owner key", () => {
  const files = [...sources(root)];
  it("scans the app", () => expect(files.length).toBeGreaterThan(50));
  it("no module reads OWNER_KEY or DEV_SIGNER_KEY, and no dev signer, AppKit or Hedera code remains", () => {
    const hits = files.flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return /OWNER_KEY|DEV_SIGNER|dev-signer|createDevBackend|@reown\/appkit|hedera/i.test(text) ? [relative(root, f)] : [];
    });
    expect(hits).toEqual([]);
  });
  it("the only WalletConnect code is the ethereum-provider (the wallet signs; the app holds no key)", () => {
    const names = files.flatMap((f) => readFileSync(f, "utf8").match(/@walletconnect\/[\w-]+/g) ?? []);
    expect(names.length).toBeGreaterThan(0);
    expect([...new Set(names)]).toEqual(["@walletconnect/ethereum-provider"]);
  });
  it("signs in the owner's wallet only: no private key helpers in app code", () => {
    const hits = files.filter((f) => !/\.test\.tsx?$/.test(f) && /privateKeyToAccount|generatePrivateKey/.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(hits).toEqual([]);
  });
});
