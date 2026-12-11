import { afterEach, describe, expect, it, vi } from "vitest";
import { deployEnv, deployEnvWarnings, liveChain, missingApiDeployEnv } from "./chain.js";

const base = { AGENT_ADDRESS: "0x00000000000000000000000000000000000000aa", V2_ROUTER: "0x0000000000000000000000000000000000000001", WETH: "0x0000000000000000000000000000000000000002", BASE_RPC_URL: "http://rpc" };
const deployer = { DEPLOYER_KEY: "deployer" };

describe("vault deploy keys", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("never hands AGENT_KEY to the deploy in production", () => {
    const env = deployEnv({ ...base, ...deployer, AGENT_KEY: "agent", NODE_ENV: "production" });
    expect(env.AGENT_KEY).toBeUndefined();
    expect(env.DEPLOYER_KEY).toBe("deployer");
  });

  it("requires DEPLOYER_KEY in production, even with AGENT_KEY", () => {
    expect(missingApiDeployEnv({ ...base, AGENT_KEY: "agent", NODE_ENV: "production" })).toEqual(["DEPLOYER_KEY"]);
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
    expect(warnings.join(" ")).toMatch(/DEPLOYER_KEY/);
    expect(warnings.join(" ")).not.toContain("agent-secret-value");
    expect(deployEnvWarnings({ ...base, ...deployer, NODE_ENV: "production" })).toEqual([]);
    expect(deployEnvWarnings({ ...base, AGENT_KEY: "agent" })).toEqual([]);
  });

  it("refuses a production deploy without the deployer, before touching the chain", async () => {
    for (const [k, v] of Object.entries({ ...base, AGENT_KEY: "agent", NODE_ENV: "production", DEPLOYER_KEY: "" })) vi.stubEnv(k, v);
    const deploy = liveChain.deployVault({ owner: "0x0000000000000000000000000000000000000001", perTradeLimit: 1n, dailyCap: 1n });
    await expect(deploy).rejects.toMatchObject({ statusCode: 503, message: "Vault deploys need DEPLOYER_KEY on the server." });
  });
});
