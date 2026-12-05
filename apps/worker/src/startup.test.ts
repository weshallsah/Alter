import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));

/** Start the real worker entry point with the given network settings; it must stop before it needs a database. */
function start(network: string, mirror: string) {
  return spawnSync(process.execPath, ["--import", "tsx", entry], {
    env: { ...process.env, HEDERA_NETWORK: network, HEDERA_MIRROR_NODE_URL: mirror, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" },
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("worker startup", () => {
  it("refuses to start when HEDERA_NETWORK and the mirror node URL point at different networks", () => {
    const run = start("testnet", "https://mainnet-public.mirrornode.hedera.com");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('worker: refusing to start. HEDERA_NETWORK is "testnet" but HEDERA_MIRROR_NODE_URL "https://mainnet-public.mirrornode.hedera.com" is a mainnet mirror node.');
  }, 60_000);

  it("refuses a mirror node URL that names no network", () => {
    const run = start("testnet", "http://localhost:5551");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/worker: refusing to start\. .*does not name one network/);
  }, 60_000);
});
