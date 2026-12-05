import { demoMode, hashscanBase, mirrorUrl, networkName } from "@alter/chain";

/** How habits are found and drafted. Every value has the default the app shipped with. */
export interface HabitSettings {
  /** Windows tried, in minutes (HABIT_WINDOWS_MIN, comma-separated). */
  windowsMin: number[];
  /** Smallest drop that counts as a dip, in percent (HABIT_MIN_DIP_PCT). */
  minDipPct: number;
  /** Supporting buys a habit needs (HABIT_MIN_TRADES). */
  minTrades: number;
  /** Exposure stop on a drafted habit card, in percent of the wallet (HABIT_MAX_EXPOSURE_PCT). */
  maxExposurePct: number;
}

export const HABIT_DEFAULTS: HabitSettings = { windowsMin: [1, 5, 15, 60, 240], minDipPct: 0.2, minTrades: 5, maxExposurePct: 50 };

export interface AppConfig {
  network: string;
  /** HashScan base for the network, e.g. https://hashscan.io/testnet. */
  hashscanUrl: string;
  mirrorUrl: string;
  vault: { id: string | null; address: string | null };
  /** ALTER_DEMO: seeded and sample data are shown (and labelled) only when this is on. */
  demo: boolean;
  habit: HabitSettings;
  /** Settings that were set but could not be read; their defaults are used instead. */
  warnings: string[];
}

const num = (env: NodeJS.ProcessEnv, name: string, fallback: number, ok: (n: number) => boolean, warnings: string[]) => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (Number.isFinite(n) && ok(n)) return n;
  warnings.push(`${name}="${raw}" is not valid; using ${fallback}.`);
  return fallback;
};

/** Habit thresholds from the environment. A bad value falls back to its default and is reported, never guessed. */
export function readHabitSettings(env: NodeJS.ProcessEnv = process.env, warnings: string[] = []): HabitSettings {
  let windowsMin = HABIT_DEFAULTS.windowsMin;
  const rawWindows = env.HABIT_WINDOWS_MIN?.trim();
  if (rawWindows) {
    const parsed = rawWindows.split(",").map((w) => Number(w.trim()));
    if (parsed.length > 0 && parsed.every((w) => Number.isInteger(w) && w >= 1 && w <= 1440)) windowsMin = [...new Set(parsed)].sort((a, b) => a - b);
    else warnings.push(`HABIT_WINDOWS_MIN="${rawWindows}" is not valid; using ${HABIT_DEFAULTS.windowsMin.join(",")}.`);
  }
  return {
    windowsMin,
    minDipPct: num(env, "HABIT_MIN_DIP_PCT", HABIT_DEFAULTS.minDipPct, (n) => n > 0 && n < 100, warnings),
    minTrades: num(env, "HABIT_MIN_TRADES", HABIT_DEFAULTS.minTrades, (n) => Number.isInteger(n) && n >= 2, warnings),
    maxExposurePct: num(env, "HABIT_MAX_EXPOSURE_PCT", HABIT_DEFAULTS.maxExposurePct, (n) => n > 0 && n <= 100, warnings),
  };
}

export function readAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const warnings: string[] = [];
  const habit = readHabitSettings(env, warnings);
  return {
    network: networkName(),
    hashscanUrl: hashscanBase(),
    mirrorUrl: mirrorUrl(),
    vault: { id: env.SMART_WALLET_ID || null, address: env.SMART_WALLET_ADDRESS || null },
    demo: demoMode(),
    habit,
    warnings,
  };
}
