import type { CharterInput, Intent } from "./schemas.js";

/** JSON with object keys sorted at every level, so equal values always give equal text (and equal hashes). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** The text a Charter's hash is taken over. Token lists are sorted so their order does not matter. */
export function charterHashInput(c: CharterInput): string {
  return canonicalJson({
    allowedTokens: [...c.allowedTokens].sort(),
    bannedTokens: [...c.bannedTokens].sort(),
    maxTradeAmount: c.maxTradeAmount,
    dailyCapAmount: c.dailyCapAmount,
    maxSlippageBps: c.maxSlippageBps,
    statement: c.statement,
  });
}

/** The text an intent's hash is taken over. */
export function intentHashInput(i: Intent): string {
  return canonicalJson({
    id: i.id,
    cardId: i.cardId,
    tokenIn: i.tokenIn,
    tokenOut: i.tokenOut,
    amountIn: i.amountIn,
    expectedSlippageBps: i.expectedSlippageBps,
    createdAt: i.createdAt,
    // Only a sell adds these, so every buy intent hashes exactly as before.
    ...(i.side === "sell" ? { side: i.side, tokenAmount: i.tokenAmount } : {}),
  });
}
