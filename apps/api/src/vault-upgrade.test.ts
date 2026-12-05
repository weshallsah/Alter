import { idToAddress } from "@alter/chain";
import { CallSchema } from "@alter/core";
import { schema } from "@alter/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movePlan } from "./vault-move.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const alice = testAccount("0.0.8301", "ED25519");
const OTHER = "0.0.3333";
const sauce = { tokenId: TOKEN, address: idToAddress(TOKEN), symbol: "SAUCE", decimals: 6 };

describe("movePlan", () => {
  it("allows the tokens first, then moves HBAR and each token out of the old vault and into the new one", () => {
    const { calls, left } = movePlan({
      from: { contractId: "0.0.1" },
      to: { contractId: "0.0.2" },
      hbar: 150_000_000n,
      allow: [sauce, sauce],
      held: [{ token: sauce, units: 2_500_000n }],
      canReceive: () => true,
    });
    expect(left).toEqual([]);
    expect(calls.map((c) => [c.contractId, c.fn, c.label])).toEqual([
      ["0.0.2", "setTokenAllowed", `Allow SAUCE (${TOKEN}) in your new vault`],
      ["0.0.1", "withdraw", "Take 1.5 HBAR out of your old vault"],
      ["0.0.2", "deposit", "Put 1.5 HBAR into your new vault"],
      ["0.0.1", "withdrawToken", "Take 2.5 SAUCE out of your old vault"],
      ["0.0.2", "depositToken", "Put 2.5 SAUCE into your new vault"],
    ]);
    expect(calls[2]!.payableHbar).toBe("1.5");
    expect(calls[3]!.args).toEqual([sauce.address, "2500000"]);
    // Every call passes the same schema the browser checks before signing.
    for (const c of calls) expect(CallSchema.safeParse(c).success).toBe(true);
  });

  it("leaves a token the owner's account can't take in the old vault, and says so", () => {
    const { calls, left } = movePlan({
      from: { contractId: "0.0.1" },
      to: { contractId: "0.0.2" },
      hbar: 0n,
      allow: [sauce],
      held: [{ token: sauce, units: 1_000_000n }],
      canReceive: () => false,
    });
    expect(calls.map((c) => c.fn)).toEqual(["setTokenAllowed"]);
    expect(left).toEqual([{ tokenId: TOKEN, symbol: "SAUCE", amount: "1" }]);
  });
});

describe("POST /vault/upgrade", () => {
  let s: Harness;
  let cookie: string;
  beforeEach(async () => {
    s = await harness([alice]);
    cookie = await signIn(s.app, alice);
  });
  afterEach(() => s.close());
  const send = (method: "GET" | "POST", url: string) => s.app.inject({ method, url, headers: { cookie } });

  async function oldVault() {
    const row = await giveVault(s, alice);
    const fake = s.chain.vaults.get(row.address.toLowerCase())!;
    fake.version = 1;
    fake.balance = 300_000_000n;
    fake.tokens.set(TOKEN, 4_000_000n);
    s.chain.allow(row.address, TOKEN);
    s.chain.allow(row.address, OTHER);
    s.chain.receivable.add(`${alice.accountId}|${TOKEN}`);
    return row;
  }

  it("says in /me that an old vault can't sell, and a new one can", async () => {
    await oldVault();
    expect((await send("GET", "/me")).json().vault).toMatchObject({ canSell: false });
    await send("POST", "/vault/upgrade");
    const me = (await send("GET", "/me")).json().vault;
    expect(me.canSell).toBe(true);
  });

  it("deploys a new vault, points Alter at it, and answers the moves; a second call answers the same moves", async () => {
    const old = await oldVault();
    const res = await send("POST", "/vault/upgrade");
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(s.chain.deploys).toHaveLength(1);
    expect(body.vault.contractId).not.toBe(old.contractId);
    expect(body.vault.movingFrom).toEqual({ contractId: old.contractId, address: old.address.toLowerCase() });
    expect(body.calls.map((c: { fn: string; contractId: string }) => [c.fn, c.contractId === old.contractId ? "old" : "new"])).toEqual([
      ["setTokenAllowed", "new"],
      ["setTokenAllowed", "new"],
      ["withdraw", "old"],
      ["deposit", "new"],
      ["withdrawToken", "old"],
      ["depositToken", "new"],
    ]);
    const [row] = await s.db.db.select().from(schema.vaults);
    expect(row).toMatchObject({ contractId: body.vault.contractId, previousContractId: old.contractId });

    // A reload answers the stored moves and deploys nothing.
    const again = await send("POST", "/vault/upgrade");
    expect(again.json().calls).toEqual(body.calls);
    expect(s.chain.deploys).toHaveLength(1);
  });

  it("ends the move on done, and refuses to upgrade a vault that can already sell", async () => {
    await oldVault();
    await send("POST", "/vault/upgrade");
    const done = await send("POST", "/vault/upgrade/done");
    expect(done.statusCode).toBe(200);
    expect(done.json().vault.movingFrom).toBeUndefined();
    const [row] = await s.db.db.select().from(schema.vaults);
    expect(row!.moveCalls).toBeNull();
    const twice = await send("POST", "/vault/upgrade");
    expect(twice.statusCode).toBe(409);
    expect(twice.json().error).toMatch(/already sell/);
  });

  it("needs a vault", async () => {
    expect((await send("POST", "/vault/upgrade")).statusCode).toBe(409);
  });
});
