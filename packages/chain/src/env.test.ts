import { afterEach, describe, expect, it } from "vitest";
import { demoMode, hashscanSchedule, hashscanTx, networkName, requireDemoMode } from "./env.js";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("links and flags from config", () => {
  it("builds HashScan links from HASHSCAN_URL and the network", () => {
    process.env.HEDERA_NETWORK = "testnet";
    delete process.env.HASHSCAN_URL;
    expect(hashscanTx("0.0.1@1.2")).toBe("https://hashscan.io/testnet/transaction/0.0.1@1.2");
    process.env.HASHSCAN_URL = "https://scan.example/";
    expect(hashscanSchedule("0.0.9")).toBe("https://scan.example/testnet/schedule/0.0.9");
    expect(hashscanTx("0.0.1@1.2", "mainnet")).toBe("https://scan.example/mainnet/transaction/0.0.1@1.2");
  });

  it("reads the network name, testnet when unset", () => {
    delete process.env.HEDERA_NETWORK;
    expect(networkName()).toBe("testnet");
  });

  it("demo mode is off unless ALTER_DEMO is set to a true value", () => {
    delete process.env.ALTER_DEMO;
    expect(demoMode()).toBe(false);
    for (const v of ["1", "true", "ON"]) {
      process.env.ALTER_DEMO = v;
      expect(demoMode()).toBe(true);
    }
    process.env.ALTER_DEMO = "0";
    expect(demoMode()).toBe(false);
  });

  it("a demo-only script stops with the line to add when demo mode is off", () => {
    delete process.env.ALTER_DEMO;
    expect(() => requireDemoMode("The gate run")).toThrow(/The gate run needs demo mode[\s\S]*ALTER_DEMO=1/);
    process.env.ALTER_DEMO = "1";
    expect(() => requireDemoMode("The gate run")).not.toThrow();
  });
});
