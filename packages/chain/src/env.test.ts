import { afterEach, describe, expect, it } from "vitest";
import { assertBaseSepolia, basescanAddress, basescanToken, basescanTx, chain, requireEnv, rpcUrl } from "./env.js";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("env", () => {
  it("is Base Sepolia, chain id 84532", () => {
    expect(chain.id).toBe(84532);
  });
  it("reads the rpc url from BASE_RPC_URL and falls back to the public endpoint", () => {
    process.env.BASE_RPC_URL = "https://rpc.example";
    expect(rpcUrl()).toBe("https://rpc.example");
    delete process.env.BASE_RPC_URL;
    expect(rpcUrl()).toBe("https://sepolia.base.org");
  });
  it("names the missing variable", () => {
    delete process.env.V2_ROUTER;
    expect(() => requireEnv("V2_ROUTER")).toThrow(/V2_ROUTER is not set/);
  });
  it("refuses any chain id but 84532", () => {
    expect(() => assertBaseSepolia({})).not.toThrow();
    expect(() => assertBaseSepolia({ BASE_CHAIN_ID: "84532" })).not.toThrow();
    expect(() => assertBaseSepolia({ BASE_CHAIN_ID: "8453" })).toThrow(/only runs on Base Sepolia/);
  });
  it("builds Basescan links, from BASESCAN_URL when set", () => {
    delete process.env.BASESCAN_URL;
    expect(basescanTx("0xab")).toBe("https://sepolia.basescan.org/tx/0xab");
    expect(basescanAddress("0xcd")).toBe("https://sepolia.basescan.org/address/0xcd");
    expect(basescanToken("0xef")).toBe("https://sepolia.basescan.org/token/0xef");
    process.env.BASESCAN_URL = "https://scan.example/";
    expect(basescanTx("0xab")).toBe("https://scan.example/tx/0xab");
  });
});
