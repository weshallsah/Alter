import { afterEach, describe, expect, it } from "vitest";
import { assertNetworkConfig, demoMode, hashscanSchedule, hashscanTx, networkConfigError, networkName, requireDemoMode } from "./env.js";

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

  it("the network and the mirror node must name the same network", () => {
    const check = (network: string | undefined, mirror: string | undefined) => networkConfigError({ HEDERA_NETWORK: network, HEDERA_MIRROR_NODE_URL: mirror });
    expect(check(undefined, undefined)).toBeNull();
    expect(check("testnet", "https://testnet.mirrornode.hedera.com/")).toBeNull();
    expect(check("mainnet", "https://mainnet-public.mirrornode.hedera.com")).toBeNull();
    expect(check("mainnet", "https://mainnet.mirrornode.hedera.com")).toBeNull();
    expect(check("testnet", "https://mainnet-public.mirrornode.hedera.com")).toMatch(/HEDERA_NETWORK is "testnet" but .* is a mainnet mirror node/);
    expect(check("mainnet", "https://testnet.mirrornode.hedera.com")).toMatch(/is a testnet mirror node/);
    expect(check("mainnet", undefined)).toMatch(/is a testnet mirror node/);
    expect(check("previewnet", "https://testnet.mirrornode.hedera.com")).toMatch(/is a testnet mirror node/);
    expect(check("testnet", "http://localhost:5551")).toMatch(/does not name one network/);
    expect(check("testnet", "https://mytestnetmirror.example")).toMatch(/does not name one network/);
    expect(check("testnet", "not a url")).toMatch(/is not a URL/);
    expect(check("devnet", "https://testnet.mirrornode.hedera.com")).toMatch(/not one of testnet, mainnet, previewnet/);
    expect(() => assertNetworkConfig({ HEDERA_NETWORK: "testnet", HEDERA_MIRROR_NODE_URL: "https://mainnet-public.mirrornode.hedera.com" })).toThrow(/mainnet mirror node/);
  });

  it("a demo-only script stops with the line to add when demo mode is off", () => {
    delete process.env.ALTER_DEMO;
    expect(() => requireDemoMode("The gate run")).toThrow(/The gate run needs demo mode[\s\S]*ALTER_DEMO=1/);
    process.env.ALTER_DEMO = "1";
    expect(() => requireDemoMode("The gate run")).not.toThrow();
  });
});
