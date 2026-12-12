// Acceptance test, docs/watch/contract.md §12 (compose key separation), green at stage 6.
// Every key is a sentinel; real values are never loaded: the test refuses to run `docker compose config`
// while docker-compose.yml still has an `env_file` (that would read .env.base), and it only ever prints key NAMES.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const KEYS = ["AGENT_KEY", "MARKET_MOVER_KEY", "DEPLOYER_KEY", "DEV_SIGNER_KEY", "OWNER_KEY", "SPARE_MOVER_KEY", "LLM_API_KEY", "SESSION_SECRET", "PROXY_SECRET", "BASESCAN_API_KEY"] as const;
/** Which sentinel keys each service may hold (§10). Every other service holds none. */
const ALLOWED: Record<string, string[]> = {
  worker: ["AGENT_KEY", "LLM_API_KEY"],
  api: ["BASESCAN_API_KEY", "LLM_API_KEY", "SESSION_SECRET"],
  follower: ["MARKET_MOVER_KEY"],
  migrate: [],
  web: [],
  postgres: [],
};

function dockerAvailable(): boolean {
  try {
    execFileSync("docker", ["compose", "version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const noDocker = dockerAvailable() ? false : "docker compose is not available here; the stage 6 gate runs this with docker";

test("docker-compose.yml has no env_file (keys come by interpolation only)", () => {
  const yml = readFileSync(join(ROOT, "docker-compose.yml"), "utf8");
  const lines = yml.split(/\r?\n/).filter((l) => /^\s*env_file\s*:/.test(l) && !/^\s*#/.test(l));
  assert.equal(lines.length, 0, "docker-compose.yml still has an env_file entry");
});

test("compose key separation: sentinels reach only the services that need them", { skip: noDocker }, () => {
  const yml = readFileSync(join(ROOT, "docker-compose.yml"), "utf8");
  // Guard: with an env_file, `docker compose config` would read the real .env.base. Never run it then.
  assert.ok(!/^\s*env_file\s*:/m.test(yml), "refusing to run docker compose config while docker-compose.yml has an env_file");

  const dir = mkdtempSync(join(tmpdir(), "alter-compose-keys-"));
  try {
    const envFile = join(dir, "sentinel.env");
    writeFileSync(envFile, KEYS.map((k) => `${k}=SENTINEL_${k}`).join("\n") + "\n");
    // --env-file replaces the default .env, so no real value is interpolated either.
    const out = execFileSync("docker", ["compose", "--project-directory", ROOT, "-f", join(ROOT, "docker-compose.yml"), "--env-file", envFile, "config", "--format", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const config = JSON.parse(out) as { services: Record<string, { env_file?: unknown; environment?: Record<string, string | null> }> };

    for (const name of Object.keys(ALLOWED)) assert.ok(config.services[name], `not implemented: compose service ${name} (contract §10, stages 6-7)`);

    for (const [name, svc] of Object.entries(config.services)) {
      assert.equal(svc.env_file, undefined, `service ${name} has an env_file`);
      // Names of the sentinel keys this service holds, wherever they sit in its environment.
      const held = new Set<string>();
      for (const value of Object.values(svc.environment ?? {})) {
        for (const k of KEYS) if (typeof value === "string" && value.includes(`SENTINEL_${k}`)) held.add(k);
      }
      // Also catch a sentinel anywhere else in the service (command, labels, build args).
      const rest = JSON.stringify({ ...svc, environment: undefined });
      for (const k of KEYS) if (rest.includes(`SENTINEL_${k}`)) held.add(k);
      assert.deepEqual([...held].sort(), [...(ALLOWED[name] ?? [])].sort(), `service ${name} holds the wrong keys`);
    }

    // The follower runs the follow loop (§10): its command, and ALTER_ROLE for deploy/start.sh.
    const follower = config.services.follower as { command?: string[]; environment?: Record<string, string | null> };
    assert.deepEqual(follower.command, ["node", "scripts/dist/market-mover.js", "--follow"]);
    assert.equal(follower.environment?.ALTER_ROLE, "follower");
    assert.ok("FOLLOW_DRY_RUN" in (follower.environment ?? {}), "the follower reads FOLLOW_DRY_RUN");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
