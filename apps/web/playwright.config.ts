import { defineConfig, devices } from "@playwright/test";

// The app runs against the mock in e2e/mock.mjs: the api origin is a dead port and the wallet is a fake window.ethereum the test injects.
const PORT = Number(process.env.E2E_PORT ?? 3018);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL, ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: {
    command: `next dev -H 127.0.0.1 --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 180_000,
    env: { API_URL: "http://127.0.0.1:9", NEXT_PUBLIC_DEFAULT_TOKEN: "0x0000000000000000000000000000000000120f46", NEXT_PUBLIC_V2_ROUTER: "0x1111111111111111111111111111111111110002" },
  },
});
