// Loads the repo-root .env and .env.base into process.env (existing variables win). Values are never printed.
import { readFileSync } from "node:fs";

export function loadEnvFiles(files: string[] = ["../.env", "../.env.base"], opts: { skipKeys?: boolean } = {}): void {
  for (const file of files) {
    try {
      for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split(/\r?\n/)) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
        if (!m) continue;
        if (opts.skipKeys && /KEY/.test(m[1]!)) continue;
        process.env[m[1]!] ??= m[2]!;
      }
    } catch {
      // file missing
    }
  }
}
