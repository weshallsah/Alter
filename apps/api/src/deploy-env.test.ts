import { afterEach, describe, expect, it, vi } from "vitest";
import { deployEnv, deployEnvWarnings, liveChain, missingApiDeployEnv } from "./chain.js";

const base = { AGENT_ACCOUNT_ID: "0.0.10", SAUCERSWAP_ROUTER: "0x1", WHBAR_TOKEN_ID: "0.0.15058", HEDERA_RPC_URL: "http://rpc" };
const deployer = { DEPLOYER_ACCOUNT_ID: "0.0.11", DEPLOYER_KEY: "deployer" };

describe("vault deploy keys", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("never hands AGENT_KEY to the deploy in production", () => {
    const env = deployEnv({ ...base, ...deployer, AGENT_KEY: "agent", NODE_ENV: "production" });
    expect(env.AGENT_KEY).toBeUndefined();
    expect(env.DEPLOYER_KEY).toBe("deployer");
  });

  it("requires DEPLOYER_ACCOUNT_ID and DEPLOYER_KEY in production, even with AGENT_KEY", () => {
    expect(missingApiDeployEnv({ ...base, AGENT_KEY: "agent", NODE_ENV: "production" })).toEqual(["DEPLOYER_ACCOUNT_ID", "DEPLOYER_KEY"]);
    expect(missingApiDeployEnv({ ...base, DEPLOYER_KEY: "deployer", NODE_ENV: "production" })).toEqual(["DEPLOYER_ACCOUNT_ID"]);
    expect(missingApiDeployEnv({ ...base, ...deployer, NODE_ENV: "production" })).toEqual([]);
  });

  it("keeps the AGENT_KEY fallback for local development", () => {
    expect(deployEnv({ ...base, AGENT_KEY: "agent", NODE_ENV: "development" }).AGENT_KEY).toBe("agent");
    expect(missingApiDeployEnv({ ...base, AGENT_KEY: "agent" })).toEqual([]);
    expect(missingApiDeployEnv({ ...base })).toEqual(["AGENT_KEY"]);
  });

  it("warns at boot in production, naming env vars and never their values", () => {
    const warnings = deployEnvWarnings({ ...base, AGENT_KEY: "agent-secret-value", NODE_ENV: "production" });
    expect(warnings).toHaveLength(2);
    expect(warnings.join(" ")).toMatch(/DEPLOYER_ACCOUNT_ID, DEPLOYER_KEY/);
    expect(warnings.join(" ")).not.toContain("agent-secret-value");
    expect(deployEnvWarnings({ ...base, ...deployer, NODE_ENV: "production" })).toEqual([]);
    expect(deployEnvWarnings({ ...base, AGENT_KEY: "agent" })).toEqual([]);
  });

  it("refuses a production deploy without the deployer, before touching the chain", async () => {
    for (const [k, v] of Object.entries({ ...base, AGENT_KEY: "agent", NODE_ENV: "production", DEPLOYER_ACCOUNT_ID: "", DEPLOYER_KEY: "" })) vi.stubEnv(k, v);
    const deploy = liveChain.deployVault({ owner: "0x0000000000000000000000000000000000000001", perTradeLimit: 1n, dailyCap: 1n });
    await expect(deploy).rejects.toMatchObject({ statusCode: 503, message: "Vault deploys need DEPLOYER_ACCOUNT_ID, DEPLOYER_KEY on the server." });
  });
});
