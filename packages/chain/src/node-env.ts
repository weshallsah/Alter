/** Node-only: kept out of the package index so no bundler ever traces the repo-root .env. */

/**
 * Load the repo-root .env for local runs. Variables already set in the
 * environment win, and a missing file is fine (Docker passes env directly).
 */
export function loadRootEnv(): void {
  try {
    process.loadEnvFile(new URL("../../../.env", import.meta.url));
  } catch {
    // no .env file
  }
}

/** The names among `names` that are unset or empty. Pure. */
export const missingEnv = (names: readonly string[], env: Record<string, string | undefined>): string[] => names.filter((n) => !env[n]);

/** With NODE_ENV=production, exit at boot naming every missing (or `invalid`) variable instead of running on a silent default. */
export function exitIfMissingInProduction(role: string, names: readonly string[], invalid: string[] = [], env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== "production") return;
  const missing = [...missingEnv(names, env), ...invalid];
  if (missing.length === 0) return;
  console.error(`${role}: cannot start in production, missing or invalid: ${missing.join(", ")}`);
  process.exit(1);
}
