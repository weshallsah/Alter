import { idToAddress, type Address } from "@alter/chain";
import { CallSchema } from "@alter/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseAgentInput } from "./routes/wallet.js";
import { FAKE_AGENT, giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";
import { agentParty, ZERO_ADDRESS } from "./vault-view.js";

const alice = testAccount("0.0.8101", "ED25519");
const bob = testAccount("0.0.8102", "ECDSA");
const helper = testAccount("0.0.8103", "ED25519");

describe("agent key input", () => {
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
    const loner = testAccount("0.0.8199");
    const h2 = await harness([loner]);
    const cookie = await signIn(h2.app, loner);
    expect((await h2.app.inject({ method: "GET", url: "/wallet", headers: { cookie } })).statusCode).toBe(409);
    await h2.close();
  });

  it("each user reads only their own vault from the chain, allowlist from its events", async () => {
    h.chain.allow(vaults.alice.address, TOKEN);
    const a = (await view("alice")).json().wallet;
    const b = (await view("bob")).json().wallet;
    expect(a).toMatchObject({ vaultId: vaults.alice.contractId, owner: { accountId: alice.accountId }, allowlist: [{ tokenId: TOKEN, symbol: "SAUCE" }] });
    expect(b).toMatchObject({ vaultId: vaults.bob.contractId, owner: { accountId: bob.accountId }, allowlist: [] });
    expect(a.agent).toMatchObject({ address: FAKE_AGENT });
  });

  it("revoking needs an explicit confirmation and returns setAgent(0) to sign; nothing is sent by the api", async () => {
    expect((await post("alice", "/wallet/agent/revoke", {})).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent/revoke", { confirm: true })).statusCode).toBe(400);
    const res = await post("alice", "/wallet/agent/revoke", { confirm: "revoke" });
    expect(res.statusCode).toBe(200);
    const [call] = res.json().calls;
    expect(CallSchema.parse(call)).toMatchObject({ contractId: vaults.alice.contractId, fn: "setAgent", args: [ZERO_ADDRESS] });
    expect((await view("alice")).json().wallet.agent).not.toBeNull();
  });

  it("confirm answers only once the chain names the agent, and only for the caller's vault", async () => {
    const early = await post("alice", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: ["0.0.8101@1.1"] });
    expect(early.statusCode).toBe(409);
    h.chain.setAgent(vaults.alice.address, ZERO_ADDRESS);
    const ok = await post("alice", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: ["0.0.8101@1.1"] });
    expect(ok.json()).toEqual({ ok: true, agent: null });
    expect((await view("alice")).json().wallet.agent).toBeNull();
    expect((await view("bob")).json().wallet.agent).toMatchObject({ address: FAKE_AGENT });
    expect((await post("bob", "/wallet/agent/confirm", { agent: ZERO_ADDRESS, txIds: [] })).statusCode).toBe(409);
  });

  it("setting an agent needs a confirmation, a known account and not the owner; it returns setAgent to sign", async () => {
    expect((await post("alice", "/wallet/agent", { agent: helper.accountId })).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent", { agent: ZERO_ADDRESS, confirm: true })).statusCode).toBe(400);
    expect((await post("alice", "/wallet/agent", { agent: "0.0.4040404", confirm: true })).statusCode).toBe(400);
    const self = await post("alice", "/wallet/agent", { agent: alice.accountId, confirm: true });
    expect(self.statusCode).toBe(400);
    expect(self.json().error).toMatch(/owner cannot also be the agent/);
    expect((await post("alice", "/wallet/agent", { agent: idToAddress(alice.accountId), confirm: true })).statusCode).toBe(400);

    const res = await post("alice", "/wallet/agent", { agent: helper.accountId, confirm: true });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.agent).toEqual({ address: idToAddress(helper.accountId), accountId: helper.accountId });
    expect(body.calls).toEqual([
      { contractId: vaults.alice.contractId, fn: "setAgent", args: [idToAddress(helper.accountId)], gas: 100_000, label: `Make ${helper.accountId} the agent of your vault` },
    ]);
    h.chain.setAgent(vaults.alice.address, idToAddress(helper.accountId) as Address);
    const ok = await post("alice", "/wallet/agent/confirm", { agent: idToAddress(helper.accountId), txIds: ["0.0.8101@1.2"] });
    expect(ok.json()).toEqual({ ok: true, agent: idToAddress(helper.accountId) });
  });
});
