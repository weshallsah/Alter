// Read and update single lines of the repo-root .env. Values are never printed.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));

/** Set NAME=value in the repo-root .env, replacing the line if it exists, and in this process. */
export function saveEnvValue(name: string, value: string): void {
  const env = readFileSync(ENV_PATH, "utf8");
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  const next = pattern.test(env) ? env.replace(pattern, line) : `${env.replace(/\s*$/, "")}\n${line}\n`;
  writeFileSync(ENV_PATH, next);
  process.env[name] = value;
}

export function fail(script: string, message: string): never {
  console.error(`${script}: ${message}`);
  process.exit(1);
}
