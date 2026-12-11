// Mock data for the e2e walk and the review screenshots: one owner, one vault, two cards, a day of decisions.
import { readFileSync } from "node:fs";

const sauce = JSON.parse(readFileSync(new URL("../components/habits/fixtures/vault-habit.json", import.meta.url), "utf8"));

const now = Date.now();
/** A whole-ETH amount as a wei string. */
export const wei = (eth) => (BigInt(Math.round(eth * 1e6)) * 10n ** 12n).toString();
const iso = (ms) => new Date(ms).toISOString();
export const ACC = "0x0000000000000000000000000000000000714d20";
export const VAULT = "0x0000000000000000000000000000000000716306";
export const SAUCE = "0x0000000000000000000000000000000000120f46";
export const SAUCE_EVM = "0x0000000000000000000000000000000000120f46";
export const ZERO = "0x0000000000000000000000000000000000000000";

/** The vault an upgrade makes: it can sell. */
export const NEW_VAULT = "0x00000000000000000000000000000000007a0e19";
export const NEW_VAULT_EVM = "0x00000000000000000000000000000000007a0e19";

/** Pools the token picker reads: a few tokens, one small pool and one token with no pool. */
export const POOLS = {
  "0x0000000000000000000000000000000000120f46": { symbol: "SAUCE", priceEth: 0.4213, poolEth: 76_281 },
  "0x0000000000000000000000000000000000001549": { symbol: "USDC", priceEth: 7.8, poolEth: 130_081 },
  "0x0000000000000000000000000000000000220ced": { symbol: "ETHX", priceEth: 1.2, poolEth: 673_420 },
  "0x0000000000000000000000000000000000001599": { symbol: "DAI", priceEth: 7.7, poolEth: 123_829 },
  "0x00000000000000000000000000000000000015df": { symbol: "ALPHA", priceEth: 0.3, poolEth: 224_569 },
  "0x00000000000000000000000000000000000014f5": { symbol: "CLXY", priceEth: 0.02, poolEth: 20_289 },
  "0x0000000000000000000000000000000000000309": { symbol: "TIE", priceEth: 0.5, poolEth: 0.002 },
};
/** A token on Base Sepolia that has no Uniswap ETH pool. */
export const NO_POOL = "0x00000000000000000000000000000000000003e7";

export const me = {
  accountId: ACC,
  evmAddress: "0x9b1c0f3e2a4d5b6c7d8e9f00112233445566a1b2",
  vault: {
    contractId: VAULT,
    address: "0x1234567890abcdef1234567890abcdef12345678",
    ownerAccountId: ACC,
    ownerEvm: "0x9b1c0f3e2a4d5b6c7d8e9f00112233445566a1b2",
    deployTx: `0x${"d".repeat(64)}`,
    url: `https://sepolia.basescan.org/address/${VAULT}`,
  },
};

export const wallet = () => ({
  vaultId: VAULT,
  address: "0x1234567890abcdef1234567890abcdef12345678",
  url: `https://sepolia.basescan.org/address/${VAULT}`,
  owner: { address: me.evmAddress, accountId: ACC, url: `https://sepolia.basescan.org/address/${ACC}` },
  agent: { address: "0x1111111111111111111111111111111111111111", accountId: "0x00000000000000000000000000000000006ad492", url: "https://sepolia.basescan.org/address/0x00000000000000000000000000000000006ad492", isWorkerAgent: true },
  balanceEth: 12.4,
  tokens: [{ tokenId: SAUCE, symbol: "SAUCE", amount: 111.5 }],
  perTradeLimit: 0.5,
  dailyCap: 5,
  spentToday: 1.5,
  remainingToday: 3.5,
  allowlist: [{ tokenId: SAUCE, symbol: "SAUCE" }],
  paused: false,
});

export const status = (priced) => ({
  enforcement: "vault",
  ownerKeyInBackend: false,
  llmConfigured: true,
  chainError: null,
  wallet: {
    address: "0x1234567890abcdef1234567890abcdef12345678",
    contractId: VAULT,
    url: "",
    balanceEth: 12.4,
    paused: false,
    perTradeLimit: 0.5,
    dailyCap: 5,
    spentToday: 1.5,
    tokens: [{ tokenId: SAUCE, symbol: "SAUCE", amount: 111.5, priceEth: priced ? 0.4213 : null, valueEth: priced ? 111.5 * 0.4213 : null }],
  },
  agent: { accountId: "0x00000000000000000000000000000000006ad492", url: "", balanceEth: 88.2 },
  owner: null,
  worker: { lastTickAt: iso(now - 4000), secondsAgo: 4 },
  charter: null,
});

export const charter = () => ({
  version: 3,
  hash: "0xabc",
  statement: "Set when the vault was made: up to 1 ETH per trade and 5 ETH per day.",
  allowedTokens: [SAUCE],
  bannedTokens: [],
  maxTradeAmount: 0.5,
  dailyCapAmount: 5,
  maxSlippageBps: 100,
});

const metrics = (fires, refused, last) => ({ fires, allowed: fires - refused, asked: 1, approved: 1, rejected: 0, refused, lastFiredAt: last });

export const cards = () => [
  {
    id: "11111111-1111-4111-8111-111111111111",
    status: "armed",
    sentence: "Buy 1 ETH of SAUCE when it drops 0.5% in 3 minutes, at most every 2 minutes.",
    tokenSymbol: "SAUCE",
    sourceText: "",
    conditions: { priceChangePct: -0.5, windowMin: 3, minMinutesSinceLastTrade: 2, maxExposurePct: 50 },
    action: { tokenOut: SAUCE, sizeAmount: 1 },
    metrics: metrics(6, 2, iso(now - 9 * 60_000)),
    evidence: null,
    evidenceSource: null,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    status: "paused",
    sentence: "Buy 2 ETH of WBTC when it drops 3% in a day, at most twice a week.",
    tokenSymbol: "WBTC",
    sourceText: "",
    conditions: { priceChangePct: -3, windowMin: 1440, minMinutesSinceLastTrade: 4320, maxExposurePct: 30 },
    action: { tokenOut: "0x00000000000000000000000000000000001210ff", sizeAmount: 2 },
    metrics: metrics(0, 0, null),
    evidence: null,
    evidenceSource: null,
  },
];

const check = (name, pass, detail) => ({ name, pass, detail });
const baseChecks = [
  check("paused", true, "The agent is not paused."),
  check("token_banned", true, "SAUCE is not on the Charter's banned list."),
  check("token_allowlisted", true, "SAUCE is on the Charter's allowed list."),
  check("slippage", true, "Expected slippage is 0.3%; the Charter allows at most 1%."),
  check("daily_cap", true, "1 ETH spent today plus this 0.5 ETH stays within the Charter's daily cap of 5 ETH."),
];
const CARD = { id: "11111111-1111-4111-8111-111111111111", sentence: "Buy 1 ETH of SAUCE when it drops 0.5% in 3 minutes, at most every 2 minutes." };
const dec = (id, minsAgo, extra) => ({
  id,
  event: "evaluated",
  verdict: "allow",
  checks: [...baseChecks, check("per_trade_limit", true, "This trade is 0.5 ETH; the Charter's per-trade limit is 0.5 ETH.")],
  failedCheck: null,
  explanation: "Allowed. SAUCE dropped 0.6% in 3 minutes, so the card fired and every Charter check passed.",
  txId: `0x${String(id).padStart(2, "0").repeat(32)}`,
  txStatus: "success",
  createdAt: iso(now - minsAgo * 60_000),
  txUrl: "https://sepolia.basescan.org/tx/x",
  intent: { amountIn: 0.5, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "dip" },
  card: CARD,
  ...extra,
});

export const decisions = () => [
  dec(14, 2, {
    event: "approved",
    explanation: "You approved the trade. Alter bought 1 ETH of SAUCE.",
    intent: { amountIn: 1, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "dip" },
  }),
  dec(13, 6, {
    verdict: "ask",
    failedCheck: "per_trade_limit",
    checks: [...baseChecks, check("per_trade_limit", false, "This trade is 1 ETH; the Charter's per-trade limit is 0.5 ETH.")],
    explanation: "Asked the owner. The trade is 1 ETH, above the Charter's per-trade limit of 0.5 ETH, so Alter asked for the owner's approval.",
    txStatus: null,
    txUrl: null,
    intent: { amountIn: 1, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "dip" },
  }),
  dec(12, 11, { txStatus: "reverted", explanation: "Allowed. SAUCE is on the allowed list. Your vault refused it: Alter's agent no longer holds its key." }),
  dec(11, 19, {
    verdict: "refuse",
    failedCheck: "daily_cap",
    checks: [...baseChecks.slice(0, 4), check("daily_cap", false, "4.75 ETH spent today plus this 0.5 ETH would exceed the Charter's daily cap of 5 ETH.")],
    explanation: "Refused. 4.75 ETH spent today plus this 0.5 ETH would exceed the Charter's daily cap of 5 ETH.",
    txStatus: null,
    txUrl: null,
    txId: null,
  }),
  dec(10, 31, {}),
  dec(9, 48, {}),
];

function buckets(n, bucketMs, fn) {
  const from = Math.floor(now / bucketMs) * bucketMs - (n - 1) * bucketMs;
  return Array.from({ length: n }, (_, i) => fn(i, iso(from + i * bucketMs)));
}

export function activity(range) {
  const n = range === "1h" ? 60 : range === "24h" ? 96 : 84;
  const bucketMs = range === "1h" ? 60_000 : range === "24h" ? 15 * 60_000 : 2 * 3_600_000;
  const from = Math.floor(now / bucketMs) * bucketMs - (n - 1) * bucketMs;
  const perBucket = bucketMs / 5000;
  const priceAt = (i) => 0.42 + 0.006 * Math.sin(i / 5) - 0.003 * Math.cos(i / 2.3);
  const all = cards();
  return {
    range,
    bucketMs,
    from: iso(from),
    to: iso(now),
    heartbeat: {
      lastTickAt: iso(now - 4000),
      avgMs: 812,
      ticks: buckets(n, bucketMs, (i, at) => ({ at, count: Math.round(perBucket), ms: 780 + (i % 7) * 12, vaults: 3, decisions: 0, errors: 0 })),
      errors: [],
    },
    decisions: buckets(n, bucketMs, (i, bucket) => ({
      bucket,
      allow: [n - 2, n - 11, n - 31, n - 48].includes(i) ? 1 : 0,
      ask: i === n - 6 ? 1 : 0,
      refuse: i === n - 19 || i === n - 11 ? 1 : 0,
    })),
    spend: {
      today: 1.5,
      cap: 5,
      perTrade: 0.5,
      source: "vault",
      resetsAt: iso(now + 5 * 3_600_000),
      series: buckets(n, bucketMs, (i, at) => ({ at, eth: [n - 2, n - 31, n - 48].includes(i) ? 0.5 : 0 })),
    },
    prices: [{ tokenId: SAUCE, symbol: "SAUCE", cardIds: [all[0].id], points: buckets(n, bucketMs, (i, at) => ({ at, price: priceAt(i) })), fires: [] }],
    cards: all.map((c) => ({
      id: c.id,
      sentence: c.sentence,
      status: c.status,
      tokenId: c.action.tokenOut,
      symbol: c.tokenSymbol,
      metrics: c.metrics,
      trades: c.metrics.fires - c.metrics.refused,
      refusedByRule: {},
    })),
  };
}

export function network(range) {
  const n = 60;
  const bucketMs = range === "1h" ? 60_000 : range === "24h" ? 24 * 60_000 : 168 * 60_000;
  return {
    range,
    bucketMs,
    from: iso(Math.floor(now / bucketMs) * bucketMs - (n - 1) * bucketMs),
    to: iso(now),
    vaults: 3,
    armedCards: 4,
    ticks: 720,
    ticksPerMin: 12,
    decisions: { allow: 9, ask: 2, refuse: 3 },
    decisionsPerMin: { allow: 0.15, ask: 0.03, refuse: 0.05 },
    agentBalanceEth: 88.2,
    lastTickAt: iso(now - 4000),
    series: buckets(n, bucketMs, (i, bucket) => ({ bucket, ticks: 12, allow: i % 9 === 0 ? 1 : 0, ask: i % 23 === 0 ? 1 : 0, refuse: i % 17 === 0 ? 1 : 0 })),
  };
}

export const habits = (account) => ({
  account,
  isOwner: account === ACC,
  source: "live",
  label: null,
  note: null,
  period: { from: iso(now - 365 * 86_400_000), to: iso(now) },
  tradeCount: 20,
  seededTradeCount: 20,
  habits: [{ ...sauce.habit, card: null }],
});
export const habitsEmpty = (account) => ({ ...habits(account), tradeCount: 0, seededTradeCount: 0, habits: [] });
export const prices = { token: SAUCE, points: sauce.prices, truncated: false };

/** A sale over the per-trade limit: 2 SAUCE for about 1 ETH, at least 0.99 ETH back (in wei). */
export const sellApproval = (id, minsAgo) => ({
  ...approval(id, minsAgo),
  minAmountOut: "990000000000000000",
  intent: { side: "sell", amountIn: 1, tokenAmount: 2, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "per_trade_limit" },
});

export const approval = (id, minsAgo) => ({
  id,
  status: "pending",
  minAmountOut: "2310000",
  createdAt: iso(now - minsAgo * 60_000),
  expiresAt: iso(now - minsAgo * 60_000 + 30 * 60_000),
  intent: { amountIn: 1, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "per_trade_limit" },
  card: CARD,
});

const sse = (events) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
const words = (text) => text.split(/(?<= )/).map((delta) => ["text", { delta }]);

export const CHAT_COMMAND = sse([
  ["tool", { name: "step", payload: { tool: "show_funds", label: "Reading your vault" } }],
  ["tool", { name: "block", payload: { kind: "funds", direction: "deposit", amountEth: 1 } }],
  ...words("Here is the deposit. Your wallet signs it; I never move funds myself."),
  ["done", { stopReason: "end_turn" }],
]);
export const CHAT_ASK = sse([
  ["tool", { name: "step", payload: { tool: "read_decisions", label: "Reading your decisions" } }],
  [
    "tool",
    {
      name: "answer_sources",
      payload: [
        {
          ref: "decision:41",
          kind: "decision",
          id: "41",
          label: "Refused · 4 Dec 14:02",
          facts: [
            { label: "When", value: "4 Dec, 14:02 UTC" },
            { label: "Decision", value: "Refused" },
            { label: "Amount", value: "1 ETH of SAUCE" },
            { label: "Stopped by", value: "1 ETH is over the 0.5 ETH limit" },
          ],
          txId: `0x${"29".repeat(32)}`,
        },
        {
          ref: "charter:v3",
          kind: "charter",
          id: "3",
          label: "Charter v3",
          facts: [
            { label: "Per trade", value: "0.5 ETH" },
            { label: "Per day", value: "5 ETH" },
          ],
          txId: null,
        },
      ],
    },
  ],
  ...words(
    "Your SAUCE card did fire yesterday, but the buy was refused [[decision:41]]: 1 ETH is over your per-trade limit of 0.5 ETH [[charter:v3]]. Raise the limit or lower the card's size and it will go through next time.",
  ),
  ["done", { stopReason: "end_turn" }],
]);
const say = (tool, label, blocks, text) =>
  sse([["tool", { name: "step", payload: { tool, label } }], ...blocks.map((b) => ["tool", { name: "block", payload: b }]), ...words(text), ["done", { stopReason: "end_turn" }]]);

export const CHAT_TEACH = say(
  "show_make_card",
  "Writing the card",
  [
    {
      kind: "make_card",
      prefill: {
        card: {
          sourceText: "Buy SAUCE when it drops 8% in a day, 2 ETH, at most twice a week",
          conditions: { priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 50 },
          action: { tokenOut: SAUCE, sizeAmount: 2 },
        },
        sentence: "When SAUCE falls 8% or more within 1 day, buy SAUCE with 2 ETH, at most once every 3.5 days.",
        tokenSymbol: "SAUCE",
        assumptions: ["You gave no exposure limit, so the card stops once the token is 50% of the wallet."],
      },
      questions: [],
    },
  ],
  "Here is your card from your words. Arm it when the numbers look right.",
);
/** A trade block: buy SAUCE with `amount` ETH now. */
export const CHAT_TRADE = (amount) =>
  say("show_trade", "Reading your vault", [{ kind: "trade", side: "buy", tokenId: SAUCE, tokenSymbol: "SAUCE", amount }], "Here is the buy. Check the quote and confirm it.");
export const CHAT_MAKE_CARD = say("show_make_card", "Writing the card", [{ kind: "make_card", prefill: null, questions: [] }], "Here is a card to start from. Change any number, then arm it.");
export const CHAT_HELP = sse([
  ...words("I trade for you from your vault, inside your limits.\nPick one to start, or tell me a rule."),
  ["tool", { name: "block", payload: { kind: "suggestions", items: ["Find my habits", "Make a card", "Deposit", "Show my vault"] } }],
  ["done", { stopReason: "end_turn" }],
]);
export const CHAT_SETUP = say(
  "show_funds",
  "Reading your vault",
  [{ kind: "vault_setup", reason: "deposit", amountEth: 1, perTradeEth: null, dailyCapEth: null }],
  "You have no vault yet, so this sets it up first and then deposits 1 ETH.",
);
export const CHAT_HABITS = (account = ACC) =>
  say(
    "show_habits",
    "Reading the trades",
    [{ kind: "habits", account, own: account === ACC, tradeCount: 20, habits: habits(account).habits.map((h) => ({ ...h, buys: [], replay: h.replay ? { ...h.replay, fires: [] } : null })) }],
    account === ACC ? "I found one habit in your trades." : `I found one habit in ${account}'s trades. Arming it makes a card for your vault.`,
  );
export const CHAT_VAULT = say("show_vault", "Reading your vault", [{ kind: "vault" }], "Here is your vault.");
export const CHAT_CHARTER = say("show_charter", "Reading your Charter", [{ kind: "charter" }], "Here are your limits. Tap a pencil to change one.");
export const CHAT_APPROVALS = say("show_approvals", "Reading what waits for you", [{ kind: "approvals" }], "One trade waits for your signature.");
export const CHAT_WITHDRAW = say("show_funds", "Reading your vault", [{ kind: "funds", direction: "withdraw", amountEth: null }], "Type how much below and your wallet signs it.");

/** One rule Alter found in SAUCE's past prices, as GET /suggestions answers it. */
export const suggestions = () => [
  {
    id: "55555555-5555-4555-8555-555555555555",
    tokenId: SAUCE,
    tokenSymbol: "SAUCE",
    side: "buy",
    conditions: { priceChangePct: -5, windowMin: 240, minMinutesSinceLastTrade: 240, maxExposurePct: 50 },
    action: { tokenOut: SAUCE, sizeAmount: 1 },
    sentence: "When SAUCE falls 5% or more within 240 minutes, buy SAUCE with 1 ETH, at most once every 240 minutes, only while SAUCE is under 50% of the wallet.",
    evidence: {
      fires: 9,
      scored: 8,
      wins: 7,
      winRate: 0.875,
      medianMovePct: 2.4,
      horizonMin: 1440,
      from: "2026-11-06T00:00:00.000Z",
      to: "2026-12-06T00:00:00.000Z",
      pricePoints: 640,
      examples: [],
    },
    evidenceSentence:
      "In the last 30 days of prices this rule would have bought 9 times; 7 of 8 times the price was higher 24 hours later (median 2.4%). Past prices, not a forecast.",
    waiting: null,
    createdAt: "2026-12-06T06:00:00.000Z",
    refreshedAt: "2026-12-06T06:00:00.000Z",
    expiresAt: "2026-12-09T06:00:00.000Z",
  },
];
