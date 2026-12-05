import { describe, expect, it } from "vitest";
import { deployerOf, missingDeployEnv } from "./vault.js";

const base = { AGENT_ACCOUNT_ID: "0.0.10", SAUCERSWAP_ROUTER: "0x1", WHBAR_TOKEN_ID: "0.0.2", HEDERA_RPC_URL: "http://x" };

describe("vault deployer", () => {
  it("deploys with DEPLOYER_KEY when both deployer names are set", () => {
    expect(deployerOf({ ...base, AGENT_KEY: "agent", DEPLOYER_ACCOUNT_ID: "0.0.11", DEPLOYER_KEY: "deployer" })).toEqual({ key: "deployer", source: "deployer" });
    expect(missingDeployEnv({ ...base, DEPLOYER_ACCOUNT_ID: "0.0.11", DEPLOYER_KEY: "deployer" })).toEqual([]);
  });

  it("falls back to AGENT_KEY without a deployer", () => {
    expect(deployerOf({ ...base, AGENT_KEY: "agent" })).toEqual({ key: "agent", source: "agent" });
    expect(missingDeployEnv({ ...base })).toEqual(["AGENT_KEY"]);
  });

  it("refuses half a deployer", () => {
    expect(() => deployerOf({ ...base, AGENT_KEY: "agent", DEPLOYER_KEY: "deployer" })).toThrow(/both/);
    expect(missingDeployEnv({ ...base, AGENT_KEY: "agent", DEPLOYER_KEY: "deployer" })).toEqual(["DEPLOYER_ACCOUNT_ID"]);
  });
});
