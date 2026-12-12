import { defineConfig, devices } from "@playwright/test";

// LIVE end-to-end run against the running docker stack (web :3000, api :3001) on Base Sepolia. No webServer: start the stack first.
export default defineConfig({
  testDir: ".",
  timeout: 3_600_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3000", ...devices["Desktop Chrome"], headless: true, viewport: { width: 1440, height: 900 }, actionTimeout: 30_000, navigationTimeout: 60_000 },
});
