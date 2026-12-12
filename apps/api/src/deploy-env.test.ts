import { describe, expect, it } from "vitest";
import { vaultDeployConfig, vaultEnvWarnings } from "./chain.js";

const env = { AGENT_ADDRESS: "0x00000000000000000000000000000000000000AA", V2_ROUTER: "0x0000000000000000000000000000000000000001", WETH: "0x0000000000000000000000000000000000000002" };

describe("vault deploy config", () => {
  it("is public values only, lowercased, with the default limits in wei", () => {
    const cfg = vaultDeployConfig({ ...env, AGENT_KEY: "secret", OWNER_KEY: "secret", DEPLOYER_KEY: "secret" });
    expect(cfg).toEqual({
      chainId: 84532,
      agent: "0x00000000000000000000000000000000000000aa",
      router: env.V2_ROUTER,
      weth: env.WETH,
      perTradeLimit: "200000000000000",
      dailyCap: "2000000000000000",
    });
    expect(JSON.stringify(cfg)).not.toContain("secret");
  });

  it("takes the default limits from the env, and never lets the cap fall below the per-trade limit", () => {
    expect(vaultDeployConfig({ ...env, VAULT_DEFAULT_PER_TRADE_ETH: "0.001", VAULT_DEFAULT_DAILY_CAP_ETH: "0.01" })).toMatchObject({ perTradeLimit: "1000000000000000", dailyCap: "10000000000000000" });
    expect(vaultDeployConfig({ ...env, VAULT_DEFAULT_PER_TRADE_ETH: "0.5" })).toMatchObject({ perTradeLimit: "500000000000000000", dailyCap: "500000000000000000" });
  });

  it("answers 503 naming each missing or malformed address, and refuses any chain but 84532", () => {
    expect(() => vaultDeployConfig({ ...env, WETH: "nope", V2_ROUTER: "" })).toThrow(/V2_ROUTER, WETH/);
    expect(() => vaultDeployConfig({ ...env, BASE_CHAIN_ID: "1" })).toThrow(/84532/);
  });

  it("warns at boot about keys the api must not hold, naming them and never their values", () => {
    const w = vaultEnvWarnings({ ...env, OWNER_KEY: "owner-secret", DEPLOYER_KEY: "deployer-secret", AGENT_KEY: "agent-secret" });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/OWNER_KEY, DEPLOYER_KEY, AGENT_KEY/);
    expect(w.join(" ")).not.toMatch(/-secret/);
    expect(vaultEnvWarnings(env)).toEqual([]);
    expect(vaultEnvWarnings({})[0]).toMatch(/registration is off/);
  });
});
