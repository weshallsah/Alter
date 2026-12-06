// A mock Alter api, mirror node and wallet for Playwright: every request the page makes is answered here.
// The wallet is the dev signer's browser side; its /api/dev-signer calls are answered with fake transaction IDs,
// so nothing reaches Hedera.
import * as F from "./fixtures.mjs";

/** Everything a test can set up or read back. */
export function createState(o = {}) {
  return {
    signed: o.signed ?? true,
    noVault: o.noVault ?? false,
    priced: o.priced ?? true,
    noPrices: o.noPrices ?? false,
    emptyHabits: o.emptyHabits ?? false,
    chatReady: o.chatReady ?? true,
    habitsDelay: o.habitsDelay ?? 0,
    habitsError: o.habitsError ?? false,
    /** Merged into /me's vault, e.g. { canSell: false } for a vault made before selling existed. */
    vaultExtra: o.vaultExtra ?? {},
    /** The scheduled transaction the mirror node serves for every schedule ID. */
    schedule: o.schedule ?? F.SCHED,
    wallet: { ...F.wallet(), ...(o.wallet ?? {}) },
    approvals: o.approvals ?? [F.approval("a1", 6)],
    decisions: o.decisions ?? F.decisions(),
    cards: o.cards ?? F.cards(),
    /** Rules Alter suggests; none unless a test asks for them. */
    suggestions: o.suggestions ?? [],
    /** Token ID to logo URL, as GET /tokens/icons answers; empty unless a test asks. */
    icons: o.icons ?? {},
    charter: o.charter === undefined ? F.charter() : o.charter,
    /** @type {string[]} */
    chat: [...(o.chat ?? [])],
    /** How long the fake wallet takes to sign, so "Confirm in HashPack" can be seen. */
    signDelay: o.signDelay ?? 900,
    /** How long the api takes to note a signed change, so "Sending to Hedera" can be seen. */
    saveDelay: o.saveDelay ?? 700,
    /** The chat trade handed to the agent, if any; `orderFails` is the reason the worker gives for failing it. */
    order: null,
    orderFails: o.orderFails ?? null,
    /** @type {string[]} */
    signed_txs: [],
    /** @type {{ path: string; method: string; body: any }[]} */
    posts: [],
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 1;

/** Routes one page to the mock. `base` is the app's origin, e.g. http://127.0.0.1:3018. */
export async function mock(page, state, base) {
  const origin = base.replace(/\/$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  await page.route(/testnet\.mirrornode\.hedera\.com/, (route) => {
    const u = route.request().url();
    if (u.includes("/schedules/")) return route.fulfill({ json: { transaction_body: state.schedule, payer_account_id: F.ACC, deleted: false, executed_timestamp: null } });
    if (u.includes("/tokens/")) return route.fulfill({ json: { decimals: "6" } });
    if (u.includes("/network/exchangerate"))
      return route.fulfill({
        json: {
          current_rate: { cent_equivalent: 127439, hbar_equivalent: 30000, expiration_time: 1 },
          next_rate: { cent_equivalent: 127439, hbar_equivalent: 30000, expiration_time: 2 },
          timestamp: "1",
        },
      });
    if (u.includes("/network/fees")) return route.fulfill({ json: { fees: [{ gas: 71, transaction_type: "ContractCall" }] } });
    if (u.includes("/accounts/")) return route.fulfill({ json: { account: F.ACC, balance: { balance: 4_213_000_000, tokens: [] } } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.route(new RegExp(`^${origin}/api/`), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api/, "");
    const m = req.method();
    const body = (() => {
      try {
        return req.postDataJSON();
      } catch {
        return null;
      }
    })();
    const json = (b, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(b) });
    if (m !== "GET") state.posts.push({ path: p, method: m, body });

    // The wallet.
    if (p === "/dev-signer") {
      if (m === "GET") return json({ accountId: F.ACC });
      if (body?.method === "hedera_signMessage") return json({ signatureMap: "c2lnbmVkLWJ5LXRoZS1tb2Nr" });
      await sleep(state.signDelay);
      const transactionId = `${F.ACC}@1764950400.${String(seq++).padStart(9, "0")}`;
      state.signed_txs.push(transactionId);
      return json({ transactionId });
    }

    // Sign-in.
    if (p === "/auth/nonce") {
      // The same CAIP-122 style text @alter/core's signInMessage writes, for this page, so the browser's check passes.
      const nonce = "e2e0123456789abcdef";
      const u = new URL(base);
      const issued = new Date();
      const message = [
        `Sign in to Alter at ${u.host}`,
        `account: ${body?.accountId ?? F.ACC}`,
        `nonce: ${nonce}`,
        `domain: ${u.host}`,
        `uri: ${u.origin}`,
        "chain: hedera:testnet",
        `issued-at: ${issued.toISOString()}`,
        `expiration-time: ${new Date(issued.getTime() + 5 * 60_000).toISOString()}`,
      ].join("\n");
      return json({ nonce, message });
    }
    if (p === "/auth/verify") {
      state.signed = true;
      return json({ ok: true });
    }
    if (p === "/auth/logout") {
      state.signed = false;
      return json({ ok: true });
    }
    if (p === "/me") return state.signed ? json(state.noVault ? { ...F.me, vault: null } : { ...F.me, vault: { ...F.me.vault, ...state.vaultExtra } }) : json({ error: "not signed in" }, 401);
    // Upgrading a vault made before selling: the new vault is Alter's from now on, and the old one can be signed on until done.
    if (p === "/vault/upgrade") {
      state.vaultExtra = {
        contractId: F.NEW_VAULT,
        address: F.NEW_VAULT_EVM,
        url: `https://hashscan.io/testnet/contract/${F.NEW_VAULT}`,
        canSell: true,
        movingFrom: { contractId: F.VAULT, address: F.me.vault.address },
      };
      return json({
        vault: { ...F.me.vault, ...state.vaultExtra },
        calls: [
          { contractId: F.NEW_VAULT, fn: "setTokenAllowed", args: [F.SAUCE_EVM, true], gas: 900000, label: "Allow SAUCE (0.0.1183558) in your new vault" },
          { contractId: F.VAULT, fn: "withdraw", args: ["300000000"], gas: 100000, label: "Take 3 HBAR out of your old vault" },
          { contractId: F.NEW_VAULT, fn: "deposit", args: [], gas: 100000, payableHbar: "3", label: "Put 3 HBAR into your new vault" },
          { contractId: F.VAULT, fn: "withdrawToken", args: [F.SAUCE_EVM, "2000000"], gas: 200000, label: "Take 2 SAUCE out of your old vault" },
          { contractId: F.NEW_VAULT, fn: "depositToken", args: [F.SAUCE_EVM, "2000000"], gas: 1, label: "Put 2 SAUCE into your new vault" },
        ],
        left: [],
      });
    }
    if (p === "/vault/upgrade/done") {
      const { movingFrom: _m, ...rest } = state.vaultExtra;
      state.vaultExtra = rest;
      return json({ vault: { ...F.me.vault, ...rest } });
    }
    if (p.startsWith("/network")) return json(F.network(url.searchParams.get("range") ?? "1h"));
    if (p === "/habits" && m === "GET") {
      const acc = url.searchParams.get("account");
      if (state.habitsDelay) await sleep(state.habitsDelay);
      if (state.habitsError) return json({ error: "SaucerSwap's history did not answer in time. Try again in a moment." }, 502);
      return json(state.emptyHabits ? F.habitsEmpty(acc) : F.habits(acc));
    }
    if (p === "/chat" && m === "GET") return json({ ready: state.chatReady });
    if (!state.signed) return json({ error: "not signed in" }, 401);

    if (p === "/wallet") return state.noVault ? json({ error: "You have no vault yet." }, 409) : json({ wallet: state.wallet });
    if (p === "/vault" && m === "POST") {
      await sleep(state.saveDelay);
      state.noVault = false;
      state.wallet = { ...state.wallet, perTradeLimit: body?.perTradeLimit ?? 2, dailyCap: body?.dailyCap ?? 6, balanceHbar: 0, tokens: [], spentToday: 0, remainingToday: body?.dailyCap ?? 6 };
      return json({ vault: F.me.vault, deployTx: F.me.vault.deployTx }, 201);
    }
    if (p === "/wallet/refresh") {
      await sleep(state.saveDelay);
      return json({ ok: true });
    }
    if (p === "/wallet/agent/revoke")
      return json({ calls: [{ contractId: F.VAULT, fn: "setAgent", args: [F.ZERO], gas: 100000, label: "Take the agent's key away from your vault" }], agent: null });
    if (p === "/wallet/agent/confirm") {
      state.wallet = { ...state.wallet, agent: body?.agent && body.agent !== F.ZERO ? F.wallet().agent : null };
      return json({ ok: true });
    }
    if (p === "/approvals") return json({ approvals: state.approvals.filter((a) => a.status === "pending") });
    if (p.startsWith("/approvals/")) {
      const id = p.split("/")[2];
      state.approvals = state.approvals.filter((a) => a.id !== id);
      return json({ ok: true });
    }
    if (p === "/status") return json(F.status(state.priced));
    if (p === "/activity") return json(F.activity(url.searchParams.get("range") ?? "1h"));
    if (p === "/decisions") return json({ decisions: state.decisions });
    if (p === "/cards" && m === "GET") return json({ cards: state.cards });
    if (/^\/cards\/[^/]+\/confirm$/.test(p)) {
      const id = p.split("/")[2];
      state.cards = state.cards.map((c) => (c.id === id ? { ...c, status: "armed" } : c));
      return json({ ok: true });
    }
    if (/^\/cards\/[^/]+\/status$/.test(p)) {
      const id = p.split("/")[2];
      state.cards = state.cards.map((c) => (c.id === id ? { ...c, status: body?.status ?? c.status } : c));
      return json({ ok: true });
    }
    if (p === "/habits/arm" || (p === "/cards" && m === "POST")) {
      const id = "33333333-3333-4333-8333-333333333333";
      const habit = F.habits(F.ACC).habits[0];
      state.cards = [...state.cards, { ...F.cards()[0], id, status: "pending_allow", sentence: habit.draftSentence }];
      return json({
        card: { id, status: "pending_allow" },
        calls: [{ contractId: F.VAULT, fn: "setTokenAllowed", args: [F.SAUCE_EVM, true], gas: 100000, label: "Let your vault trade SAUCE" }],
      });
    }
    if (p === "/suggestions" && m === "GET") return json({ suggestions: state.suggestions, lastRunAt: "2026-12-06T06:00:00.000Z" });
    if (/^\/suggestions\/[^/]+\/dismiss$/.test(p)) {
      const id = p.split("/")[2];
      state.suggestions = state.suggestions.filter((s) => s.id !== id);
      return json({ suggestion: { id, status: "dismissed" } });
    }
    if (/^\/suggestions\/[^/]+\/accept$/.test(p)) {
      const id = p.split("/")[2];
      const s = state.suggestions.find((x) => x.id === id);
      if (!s) return json({ error: "No suggestion with that ID." }, 404);
      const cardId = "66666666-6666-4666-8666-666666666666";
      state.suggestions = state.suggestions.filter((x) => x.id !== id);
      state.cards = [...state.cards, { ...F.cards()[0], id: cardId, status: "armed", sentence: s.sentence, conditions: s.conditions, action: s.action }];
      return json({ card: { id: cardId, status: "armed" }, calls: [] }, 201);
    }
    if (p === "/charter" && m === "GET") return json({ charter: state.charter });
    if (p === "/charter/prepare") {
      const per = Math.round((body?.maxTradeAmount ?? 0.5) * 1e8).toString();
      const cap = Math.round((body?.dailyCapAmount ?? 5) * 1e8).toString();
      return json({ calls: [{ contractId: F.VAULT, fn: "setLimits", args: [per, cap], gas: 100000, label: "Set your vault's limits" }] });
    }
    if (p === "/charter" && m === "POST") {
      const { txIds: _t, ...next } = body ?? {};
      state.charter = { ...state.charter, ...next, version: (state.charter?.version ?? 0) + 1 };
      state.wallet = { ...state.wallet, perTradeLimit: state.charter.maxTradeAmount, dailyCap: state.charter.dailyCapAmount };
      return json({ charter: state.charter });
    }
    // A chat trade: the agent may send a buy within the vault's per-trade limit; over it, the owner signs.
    if (p === "/trade/prepare" || (p === "/trade/orders" && m === "POST")) {
      const amount = Number(body?.amount);
      const quote = { side: "buy", tokenId: F.SAUCE, symbol: "SAUCE", amountIn: String(body?.amount), expectedOut: String(amount * 20), minOut: String(amount * 19.8), outUnit: "SAUCE", slippageBps: 100 };
      const over = amount > state.wallet.perTradeLimit;
      const reason = `${amount} HBAR is over the agent's per-trade limit of ${state.wallet.perTradeLimit} HBAR, so you sign this one.`;
      if (p === "/trade/prepare") {
        const calls = [{ contractId: F.VAULT, fn: "ownerSwap", args: [F.SAUCE_EVM, String(amount * 1e8), "1"], gas: 500000, label: `Buy SAUCE with ${amount} HBAR from your vault` }];
        return json({ calls, quote, agent: over ? { can: false, reason } : { can: true } });
      }
      if (over) return json({ error: reason }, 409);
      state.order = { id: "0b7e3f0e-6f0e-4b3c-9d52-0f3d2a9d1c11", side: "buy", tokenId: F.SAUCE, tokenSymbol: "SAUCE", amount: String(body?.amount), status: "pending", txId: null, error: null, polls: 0 };
      return json({ order: state.order, quote }, 201);
    }
    if (p.startsWith("/trade/orders/") && state.order) {
      // The worker picks it up, sends it, and it lands.
      state.order.polls++;
      if (state.order.polls === 1) state.order.status = "sending";
      else {
        state.order = { ...state.order, status: state.orderFails ? "failed" : "done", txId: state.orderFails ? null : "0.0.9@1796555000.000000001", error: state.orderFails ?? null };
        if (!state.orderFails) state.wallet = { ...state.wallet, balanceHbar: state.wallet.balanceHbar - Number(state.order.amount) };
      }
      return json({ order: state.order });
    }
    if (p === "/chat") {
      const stream = state.chat.shift();
      if (!stream) return json({ error: "The mock ran out of answers." }, 500);
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" }, body: stream });
    }
    return json({ error: `unmocked ${m} ${p}` }, 404);
  });

  await page.route(/\/habits\/prices\?/, (route) =>
    state.noPrices ? route.fulfill({ status: 502, json: { error: "down" } }) : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(F.prices) }),
  );
  // Token logos come from SaucerSwap's list; the tests never reach it. One far logo proves the dynamic lookup.
  await page.route(/\/tokens\/icons$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ byId: state.icons ?? {}, bySymbol: {} }) }),
  );
  await page.route(/\/tokens\/price\?/, (route) => {
    if (state.noPrices) return route.fulfill({ status: 502, json: { error: "down" } });
    const token = new URL(route.request().url()).searchParams.get("token") ?? "";
    if (token === F.NO_POOL) return route.fulfill({ status: 404, json: { error: "no pool", symbol: "NOPE", noPool: true } });
    const pool = F.POOLS[token];
    if (!pool) return route.fulfill({ status: 404, json: { error: `Hedera testnet has no token ${token}.` } });
    return route.fulfill({ json: { token, decimals: 6, ...pool, at: new Date().toISOString() } });
  });
}

/** Console errors worth failing on: resource 4xx (a signed-out /me) are expected noise. */
export function watchConsole(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (/Failed to load resource|unmocked|Download the React DevTools/.test(text)) return;
    errors.push(text);
  });
  return errors;
}
