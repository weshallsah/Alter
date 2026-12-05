import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { parseAgentInput } from "./routes/wallet.js";
import { agentParty, ZERO_ADDRESS } from "./vault-view.js";

describe("agent key", () => {
  it("reads an account ID or an EVM address, and refuses the zero address", () => {
    expect(parseAgentInput("0.0.11733148")).toEqual({ kind: "account", accountId: "0.0.11733148" });
    expect(parseAgentInput("0xE7C2BA03432C3A472A6CEA669CF8EDC2505C468D")).toEqual({
      kind: "address",
      address: "0xe7c2ba03432c3a472a6cea669cf8edc2505c468d",
    });
    expect(parseAgentInput(ZERO_ADDRESS)).toHaveProperty("error");
    expect(parseAgentInput("agent please")).toHaveProperty("error");
  });

  it("shows a zero agent as revoked, and says whether the agent is the worker's account", () => {
    expect(agentParty(ZERO_ADDRESS, null, "0.0.1")).toBeNull();
    expect(agentParty("0xe7c2ba03432c3a472a6cea669cf8edc2505c468d", "0.0.1", "0.0.1")?.isWorkerAgent).toBe(true);
    expect(agentParty("0xe7c2ba03432c3a472a6cea669cf8edc2505c468d", "0.0.2", "0.0.1")?.isWorkerAgent).toBe(false);
  });

  it("revoking needs an explicit confirmation", async () => {
    let called = 0;
    const owner = { setAgent: async () => (called++, { ok: true, txId: "0.0.1@1.1", status: "SUCCESS" }) };
    const app = buildApp({ checkDb: async () => true, owner: owner as never });
    expect((await app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: { confirm: true } })).statusCode).toBe(400);
    expect(called).toBe(0);
    const ok = await app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: { confirm: "revoke" } });
    expect(ok.statusCode).toBe(200);
    expect(called).toBe(1);
  });

  it("revoking calls setAgent with the zero address", async () => {
    const seen: string[] = [];
    const owner = { setAgent: async (a: string) => (seen.push(a), { ok: true, txId: "0.0.1@1.1", status: "SUCCESS" }) };
    const app = buildApp({ checkDb: async () => true, owner: owner as never });
    await app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: { confirm: "revoke" } });
    expect(seen).toEqual([ZERO_ADDRESS]);
  });

  it("revoking needs the owner key", async () => {
    const app = buildApp({ checkDb: async () => true });
    expect((await app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: { confirm: "revoke" } })).statusCode).toBe(503);
  });

  it("setting an agent needs a confirmation and a valid address", async () => {
    const owner = { setAgent: async () => ({ ok: true, txId: "0.0.1@1.1", status: "SUCCESS" }) };
    const app = buildApp({ checkDb: async () => true, owner: owner as never });
    expect((await app.inject({ method: "POST", url: "/wallet/agent", payload: { agent: "0.0.5" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/wallet/agent", payload: { agent: ZERO_ADDRESS, confirm: true } })).statusCode).toBe(400);
  });
});
