import { CallSchema } from "@alter/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseAgentInput } from "./routes/wallet.js";
import { FAKE_AGENT, giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";
import { agentParty, ZERO_ADDRESS } from "./vault-view.js";

const alice = testAccount("t8101");
const bob = testAccount("t8102");
const helper = testAccount("t8103");

describe("agent key input", () => {
  it("reads an EVM address, and refuses the zero address and anything else", () => {
    expect(parseAgentInput("0xE7C2BA03432C3A472A6CEA669CF8EDC2505C468D")).toEqual({ address: "0xe7c2ba03432c3a472a6cea669cf8edc2505c468d" });
    expect(parseAgentInput(ZERO_ADDRESS)).toHaveProperty("error");
    expect(parseAgentInput("agent please")).toHaveProperty("error");
    expect(parseAgentInput("11733148")).toHaveProperty("error");
  });

  it("shows a zero agent as revoked, and says whether the agent is the worker's address", () => {
    const agent = "0xe7c2ba03432c3a472a6cea669cf8edc2505c468d";
    expect(agentParty(ZERO_ADDRESS, agent)).toBeNull();
    expect(agentParty(agent, agent.toUpperCase().replace("0X", "0x"))?.isWorkerAgent).toBe(true);
    expect(agentParty(agent, FAKE_AGENT)?.isWorkerAgent).toBe(false);
  });
});

describe("vault view and agent key, per user", () => {
  let h: Harness;
  let cookies: Record<"alice" | "bob", string>;
  let vaults: Record<"alice" | "bob", { contractId: string; address: string }>;
  beforeEach(async () => {
    h = await harness([alice, bob, helper]);
    vaults = { alice: await giveVault(h, alice), bob: await giveVault(h, bob) };
    cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
  });
  afterEach(() => h.close());

  const post = (who: "alice" | "bob", url: string, payload: unknown) =>
    h.app.inject({ method: "POST", url, headers: { cookie: cookies[who] }, payload: payload as object });
  const view = async (who: "alice" | "bob") => {
    await post(who, "/wallet/refresh", {});
    return h.app.inject({ method: "GET", url: "/wallet", headers: { cookie: cookies[who] } });
  };

  it("needs a session and a vault", async () => {
    expect((await h.app.inject({ method: "GET", url: "/wallet" })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: "/wallet/agent/revoke", payload: { confirm: "revoke" } })).statusCode).toBe(401);
    const loner = testAccount("t8199");
    const h2 = await harness([loner]);
    const cookie = await signIn(h2.app, loner);
    expect((await h2.app.inject({ method: "GET", url: "/wallet", headers: { cookie } })).statusCode).toBe(409);
    await h2.close();
  });

  it("each user reads only their own vault from the chain, allowlist from its events", async () => {
    h.chain.allow(vaults.alice.address, TOKEN);
    const a = (await view("alice")).json().wallet;
    const b = (await view("bob")).json().wallet;
    expect(a).toMatchObject({ vaultId: vaults.alice.address, owner: { address: alice.accountId }, allowlist: [{ tokenId: TOKEN, symbol: "tAAPL" }] });
    expect(b).toMatchObject({ vaultId: vaults.bob.address, owner: { address: bob.accountId }, allowlist: [] });
    expect(a.agent).toMatchObject({ address: FAKE_AGENT });
  });

  it("revoking needs an explicit confirmation and returns setAgent(0) to sign; nothing is sent by the api", async () => {
    expect((await post("alice", "/wallet/agent/revoke", {})).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent/revoke", { confirm: true })).statusCode).toBe(400);
    const res = await post("alice", "/wallet/agent/revoke", { confirm: "revoke" });
    expect(res.statusCode).toBe(200);
    const [call] = res.json().calls;
    expect(CallSchema.parse(call)).toMatchObject({ contractId: vaults.alice.address, fn: "setAgent", args: [ZERO_ADDRESS] });
    expect((await view("alice")).json().wallet.agent).not.toBeNull();
  });

  it("confirm answers only once the chain names the agent, and only for the caller's vault", async () => {
    const early = await post("alice", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: ["0xaa1"] });
    expect(early.statusCode).toBe(409);
    h.chain.setAgent(vaults.alice.address, ZERO_ADDRESS);
    const ok = await post("alice", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: ["0xaa1"] });
    expect(ok.json()).toEqual({ ok: true, agent: null });
    expect((await view("alice")).json().wallet.agent).toBeNull();
    expect((await view("bob")).json().wallet.agent).toMatchObject({ address: FAKE_AGENT });
    expect((await post("bob", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: [] })).statusCode).toBe(409);
  });

  it("setting an agent needs a confirmation, a valid address and not the owner; it returns setAgent to sign", async () => {
    expect((await post("alice", "/wallet/agent", { agent: helper.accountId })).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent", { agent: ZERO_ADDRESS, confirm: true })).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent", { agent: "4040404", confirm: true })).statusCode).toBe(400);
    const self = await post("alice", "/wallet/agent", { agent: alice.accountId, confirm: true });
    expect(self.statusCode).toBe(400);
    expect(self.json().error).toMatch(/owner cannot also be the agent/);

    const res = await post("alice", "/wallet/agent", { agent: helper.accountId, confirm: true });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.agent).toEqual({ address: helper.accountId });
    expect(body.calls).toEqual([
      { contractId: vaults.alice.address, fn: "setAgent", args: [helper.accountId], gas: 100_000, label: `Make ${helper.accountId} the agent of your vault` },
    ]);
    h.chain.setAgent(vaults.alice.address, helper.accountId);
    const ok = await post("alice", "/wallet/agent/confirm", { agent: helper.accountId, txIds: ["0xaa2"] });
    expect(ok.json()).toEqual({ ok: true, agent: helper.accountId });
  });
});
