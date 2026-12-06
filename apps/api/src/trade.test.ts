import { idToAddress } from "@alter/chain";
import { CallSchema } from "@alter/core";
import { schema } from "@alter/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fromUnits, toUnits } from "./routes/trade.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const owner = testAccount("0.0.9301", "ED25519");
const other = testAccount("0.0.9302", "ECDSA");

let h: Harness;
let cookies: Record<string, string>;
beforeEach(async () => {
  h = await harness([owner, other]);
  cookies = { owner: await signIn(h.app, owner), other: await signIn(h.app, other) };
});
afterEach(() => h.close());

const prepare = (payload: unknown, who = "owner") =>
  h.app.inject({ method: "POST", url: "/trade/prepare", headers: { cookie: cookies[who]! }, payload: payload as object });

describe("amount units", () => {
  it("converts decimal strings without floating point", () => {
    expect(toUnits("1.5", 8)).toBe(150_000_000n);
    expect(toUnits("2", 6)).toBe(2_000_000n);
    expect(toUnits("0.1234567", 6)).toBeNull();
    expect(fromUnits(150_000_000n, 8)).toBe("1.5");
    expect(fromUnits(40_000_000n, 6)).toBe("40");
    expect(fromUnits(5n, 6)).toBe("0.000005");
  });
});

describe("POST /trade/prepare", () => {
  it("prepares one ownerSwap for a buy, with the minimum out from the quote less the slippage", async () => {
    const vault = await giveVault(h, owner);
    h.chain.allow(vault.address, TOKEN);
    const res = await prepare({ side: "buy", tokenId: TOKEN, amount: "2" });
    expect(res.statusCode).toBe(200);
    const { calls, quote } = res.json();
    // 2 HBAR buys 40 tokens in the fake pool; 1% slippage leaves 39.6.
    expect(quote).toMatchObject({ side: "buy", expectedOut: "40", minOut: "39.6", outUnit: "SAUCE", slippageBps: 100 });
    expect(calls).toEqual([
      {
        contractId: vault.contractId,
        fn: "ownerSwap",
        args: [idToAddress(TOKEN), "200000000", "39600000"],
        gas: 500_000,
        label: "Buy SAUCE with 2 HBAR from your vault, for at least 39.6 SAUCE",
      },
    ]);
    expect(CallSchema.safeParse(calls[0]).success).toBe(true);
  });

  it("prepares an ownerSell for a sell of tokens the vault holds", async () => {
    const vault = await giveVault(h, owner);
    h.chain.allow(vault.address, TOKEN);
    h.chain.vaults.get(vault.address.toLowerCase())!.tokens.set(TOKEN, 50_000_000n);
    const res = await prepare({ side: "sell", tokenId: TOKEN, amount: "20" });
    expect(res.statusCode).toBe(200);
    expect(res.json().calls[0]).toMatchObject({ fn: "ownerSell", gas: 2_000_000, args: [idToAddress(TOKEN), "20000000", "99000000"] });
    expect(res.json().quote).toMatchObject({ expectedOut: "1", minOut: "0.99", outUnit: "HBAR" });
  });

  it("uses the Charter's slippage, and refuses a banned token", async () => {
    const vault = await giveVault(h, owner);
    h.chain.allow(vault.address, TOKEN);
    const charter = { ownerAccountId: owner.accountId, version: 1, hash: "h", statement: "s", allowedTokens: [TOKEN], maxTradeAmount: 2, dailyCapAmount: 10 };
    await h.db.db.insert(schema.charters).values({ ...charter, bannedTokens: [], maxSlippageBps: 300 });
    expect((await prepare({ side: "buy", tokenId: TOKEN, amount: "1" })).json().quote).toMatchObject({ minOut: "19.4", slippageBps: 300 });
    await h.db.db.insert(schema.charters).values({ ...charter, version: 2, hash: "h2", allowedTokens: [], bannedTokens: [TOKEN], maxSlippageBps: 100 });
    const banned = await prepare({ side: "buy", tokenId: TOKEN, amount: "1" });
    expect(banned.statusCode).toBe(409);
    expect(banned.json().error).toMatch(/bans/);
  });

  it("refuses a token the vault does not allow, more than the vault holds, and too many decimals", async () => {
    const vault = await giveVault(h, owner);
    const notAllowed = await prepare({ side: "buy", tokenId: TOKEN, amount: "1" });
    expect(notAllowed.statusCode).toBe(409);
    expect(notAllowed.json().error).toMatch(/isn't allowed in your vault/);
    h.chain.allow(vault.address, TOKEN);
    // The fake vault holds 15 HBAR.
    expect((await prepare({ side: "buy", tokenId: TOKEN, amount: "16" })).json().error).toMatch(/holds 15 HBAR, less than 16/);
    expect((await prepare({ side: "sell", tokenId: TOKEN, amount: "1" })).json().error).toMatch(/holds 0 SAUCE/);
    expect((await prepare({ side: "sell", tokenId: TOKEN, amount: "0.0000001" })).statusCode).toBe(400);
    expect((await prepare({ side: "buy", tokenId: TOKEN, amount: "0" })).statusCode).toBe(400);
  });

  it("needs a session and a vault of one's own", async () => {
    expect((await h.app.inject({ method: "POST", url: "/trade/prepare", payload: { side: "buy", tokenId: TOKEN, amount: "1" } })).statusCode).toBe(401);
    expect((await prepare({ side: "buy", tokenId: TOKEN, amount: "1" }, "other")).statusCode).toBe(409);
  });
});
