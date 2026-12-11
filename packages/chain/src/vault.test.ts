import { describe, expect, it } from "vitest";
import { deployerOf, missingDeployEnv } from "./vault.js";

const base = { AGENT_ADDRESS: "0x1", V2_ROUTER: "0x2", WETH: "0x3", BASE_RPC_URL: "http://x" };

describe("vault deployer", () => {
  it("deploys with DEPLOYER_KEY when it is set", () => {
    expect(deployerOf({ ...base, AGENT_KEY: "agent", DEPLOYER_KEY: "deployer" })).toEqual({ key: "deployer", source: "deployer" });
    expect(missingDeployEnv({ ...base, DEPLOYER_KEY: "deployer" })).toEqual([]);
  });

  it("falls back to AGENT_KEY without a deployer key", () => {
    expect(deployerOf({ ...base, AGENT_KEY: "agent" })).toEqual({ key: "agent", source: "agent" });
    expect(missingDeployEnv({ ...base })).toEqual(["AGENT_KEY"]);
    expect(missingDeployEnv({ ...base, AGENT_KEY: "agent" })).toEqual([]);
    expect(() => deployerOf({ ...base })).toThrow(/AGENT_KEY/);
  });

  it("names every missing variable", () => {
    expect(missingDeployEnv({})).toEqual(["AGENT_ADDRESS", "V2_ROUTER", "WETH", "BASE_RPC_URL", "AGENT_KEY"]);
  });
});
