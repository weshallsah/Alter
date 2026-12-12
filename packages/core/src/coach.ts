// The coach: turns the Charter's refusals into what the owner is doing wrong and the one change that fixes it.
// Pure: no I/O, no clock. Every number in a sentence comes from the finding's `numbers`. See docs/coach/contract.md.
import { CARD_MIN_SIZE_ETH } from "./schemas.js";

export type CoachCheck = "slippage" | "daily_cap" | "token_banned" | "token_allowlisted" | "paused" | "revoked";
const COACH_CHECKS: readonly string[] = ["slippage", "daily_cap", "token_banned", "token_allowlisted", "paused", "revoked"];

export type CoachFix =
  | { kind: "resize"; cardId: string; fromEth: number; toEth: number }
  | { kind: "delete_card"; cardId: string }
  /** Opens the owner's signed limits flow; never applied by the server. */
  | { kind: "raise_daily_cap"; toEth: number }
  /** Opens the existing signed flow that allows the token in the vault and the Charter. */
  | { kind: "allow_token"; tokenId: string }
  | { kind: "none" };

export interface CoachFinding {
  /** `${cardId}:${check}`, or `owner:${check}` for daily_cap, paused and revoked. */
  key: string;
  check: CoachCheck;
  cardId: string | null;
  tokenSymbol: string | null;
  refusals: number;
  lastAt: string;
  mistake: string;
  fixText: string;
  fix: CoachFix;
  numbers: Record<string, number>;
}

export interface CoachCard {
  id: string;
  status: "armed" | "paused";
  tokenId: string;
  tokenSymbol: string;
  side: "buy" | "sell";
  sizeEth: number | null;
  /** ISO time the card last changed: refusals before it were for an older version of it. */
  updatedAt: string;
}

export interface CoachInput {
  /**
   * Charter refusals of the last 7 days. The caller labels them: a refusal for the fee allowance is left out (it is not
   * the owner's doing) and one for a revoked key is passed as "revoked", not "paused".
   */
  refusals: { cardId: string; check: string; at: string; amountEth: number; slippageBps: number }[];
  cards: CoachCard[];
  /** The Charter as it is now: a refusal it would no longer give is not reported. Token ids lowercase. */
  charter: { maxSlippageBps: number; dailyCapEth: number; bannedTokens: string[]; allowedTokens: string[] };
  /** tokenId (lowercase) -> the pool's ETH reserve. Missing means unknown. */
  poolEth: Record<string, number>;
  spentTodayEth: number;
  /** ISO start of the current UTC day: daily-cap refusals before it are over. */
  dayStart: string;
  /** The vault as it is now: a paused or revoked finding goes once the owner resumed or restored the agent. */
  agent: { paused: boolean; revoked: boolean };
}

/** Uniswap V2 swap fee, as the share of the input that is kept. */
const FEE_KEEP = 0.997;
/** Fire-time margin: the card fires while the price moves, so the size stays a little under the edge. */
const MARGIN = 0.9;

/** Round down (or up) to 2 significant figures. */
function sig2(n: number, dir: "down" | "up"): number {
  if (!(n > 0)) return 0;
  const step = 10 ** (Math.floor(Math.log10(n)) - 1);
  const f = dir === "down" ? Math.floor : Math.ceil;
  return Number((f(n / step + (dir === "down" ? 1e-9 : -1e-9)) * step).toPrecision(2));
}

/**
 * The largest buy, in ETH, whose expected slippage stays within `limitBps` in a pool holding `poolEth`.
 * Same measure as the worker's expectedSlippageBps: spot output vs. a Uniswap V2 quote with the 0.3% fee,
 * so slippage = 1 − 0.997·R / (R + 0.997·x). Margin 0.9, rounded down to 2 significant figures; 0 if nothing fits.
 */
export function maxBuyEth(poolEth: number, limitBps: number): number {
  const L = limitBps / 10_000;
  if (!(poolEth > 0) || L <= 1 - FEE_KEEP || L >= 1) return 0;
  const x = (poolEth * (FEE_KEEP / (1 - L) - 1)) / FEE_KEEP;
  return sig2(x * MARGIN, "down");
}

const eth = (n: number) => String(Number(n.toFixed(6)));
const pct = (n: number) => String(Number(n.toFixed(1)));

/** False when the card, the Charter or the vault has changed since, so the same trade would not be refused for this now. */
function stillRefused(check: CoachCheck, card: CoachCard, input: CoachInput, refusal: CoachInput["refusals"][number]): boolean {
  const token = card.tokenId.toLowerCase();
  // Owner-wide checks follow the vault and Charter as they are now.
  if (check === "paused") return input.agent.paused;
  if (check === "revoked") return input.agent.revoked;
  if (check === "daily_cap") return input.spentTodayEth + refusal.amountEth > input.charter.dailyCapEth;
  // A refusal of the card as it was before the owner changed it says nothing about the card now.
  if (refusal.at < card.updatedAt) return false;
  // The owner raised the slippage limit since: the same fill would now pass.
  if (check === "slippage" && refusal.slippageBps <= input.charter.maxSlippageBps) return false;
  if (check === "token_banned") return input.charter.bannedTokens.includes(token);
  if (check === "token_allowlisted") return !input.charter.allowedTokens.includes(token);
  if (check === "slippage" && card.side === "buy" && card.sizeEth !== null) {
    const pool = input.poolEth[token];
    return pool === undefined || card.sizeEth > maxBuyEth(pool, input.charter.maxSlippageBps) / MARGIN;
  }
  return true;
}

export function diagnose(input: CoachInput): CoachFinding[] {
  const cardById = new Map(input.cards.map((c) => [c.id, c]));
  const groups = new Map<string, { check: CoachCheck; cardId: string | null; rows: CoachInput["refusals"] }>();
  for (const r of input.refusals) {
    if (!COACH_CHECKS.includes(r.check) || !cardById.has(r.cardId)) continue;
    const check = r.check as CoachCheck;
    if (check === "daily_cap" && r.at < input.dayStart) continue;
    if (!stillRefused(check, cardById.get(r.cardId)!, input, r)) continue;
    const ownerLevel = check === "daily_cap" || check === "paused" || check === "revoked";
    const key = ownerLevel ? `owner:${check}` : `${r.cardId}:${check}`;
    const g = groups.get(key) ?? { check, cardId: ownerLevel ? null : r.cardId, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }

  const out: CoachFinding[] = [];
  for (const [key, g] of groups) {
    const newest = g.rows.reduce((a, b) => (b.at > a.at ? b : a));
    const base = { key, check: g.check, cardId: g.cardId, refusals: g.rows.length, lastAt: newest.at };
    const card = g.cardId ? cardById.get(g.cardId)! : null;
    const sym = card?.tokenSymbol ?? null;

    if (g.check === "slippage") {
      const c = card!;
      const size = c.sizeEth ?? newest.amountEth;
      const slip = newest.slippageBps / 100;
      const limit = input.charter.maxSlippageBps / 100;
      const pool = input.poolEth[c.tokenId.toLowerCase()];
      if (c.side === "buy" && pool !== undefined && pool > 0) {
        const to = maxBuyEth(pool, input.charter.maxSlippageBps);
        const numbers = { sizeEth: size, poolEth: pool, slippagePct: slip, limitPct: limit, toEth: to };
        const mistake = `Your ${sym} buys of ${eth(size)} ETH are too big for ${sym}'s market, which holds only ${eth(pool)} ETH: each buy would push the price about ${pct(slip)}% against you, and your Charter allows ${pct(limit)}%.`;
        if (to < CARD_MIN_SIZE_ETH) {
          out.push({ ...base, tokenSymbol: sym, mistake: `${mistake} This market is too small to trade at your limit.`, fixText: "", fix: { kind: "none" }, numbers });
        } else {
          out.push({ ...base, tokenSymbol: sym, mistake, fixText: `Apply sets this card to ${eth(to)} ETH a trade, which fits your limit.`, fix: { kind: "resize", cardId: c.id, fromEth: size, toEth: to }, numbers });
        }
      } else {
        const what = c.side === "sell" ? "sales" : "buys";
        out.push({
          ...base,
          tokenSymbol: sym,
          mistake: `Your ${sym} ${what} would get about ${pct(slip)}% less than the price, and your Charter allows ${pct(limit)}%.`,
          fixText: "",
          fix: { kind: "none" },
          numbers: { slippagePct: slip, limitPct: limit },
        });
      }
    } else if (g.check === "daily_cap") {
      const cap = input.charter.dailyCapEth;
      const spent = input.spentTodayEth;
      const largest = Math.max(...g.rows.map((r) => r.amountEth));
      const mistake = `Your cards spent ${eth(spent)} ETH today and your daily cap is ${eth(cap)} ETH, so the rest were refused until it resets at midnight UTC.`;
      // A refused card bigger than the whole cap can never trade, whatever is spent: that card is the mistake.
      const refused = new Set(g.rows.map((r) => r.cardId));
      const over = input.cards.filter((c) => refused.has(c.id) && c.side === "buy" && c.sizeEth !== null && c.sizeEth > cap).sort((a, b) => b.sizeEth! - a.sizeEth!)[0];
      if (over && cap >= CARD_MIN_SIZE_ETH) {
        out.push({ ...base, tokenSymbol: over.tokenSymbol, mistake: `Your ${over.tokenSymbol} card spends ${eth(over.sizeEth!)} ETH a trade, more than your whole daily cap of ${eth(cap)} ETH, so it can never trade.`, fixText: `Apply sets it to ${eth(cap)} ETH a trade, the most your cap allows.`, fix: { kind: "resize", cardId: over.id, fromEth: over.sizeEth!, toEth: cap }, numbers: { sizeEth: over.sizeEth!, capEth: cap, toEth: cap } });
      } else {
        const to = sig2(spent + largest, "up");
        out.push({ ...base, tokenSymbol: null, mistake, fixText: `Apply opens your Charter to raise the daily cap to ${eth(to)} ETH; you sign it in your wallet.`, fix: { kind: "raise_daily_cap", toEth: to }, numbers: { spentEth: spent, capEth: cap, toEth: to } });
      }
    } else if (g.check === "token_banned") {
      out.push({ ...base, tokenSymbol: sym, mistake: `Your Charter bans ${sym}, so this card can never trade.`, fixText: "Apply deletes this card.", fix: { kind: "delete_card", cardId: card!.id }, numbers: {} });
    } else if (g.check === "token_allowlisted") {
      out.push({ ...base, tokenSymbol: sym, mistake: `${sym} isn't on your Charter's list of stocks Alter may trade, so this card can never trade.`, fixText: `Apply opens your Charter to add ${sym}; you sign it in your wallet.`, fix: { kind: "allow_token", tokenId: card!.tokenId }, numbers: {} });
    } else if (g.check === "revoked") {
      out.push({ ...base, tokenSymbol: null, mistake: "You took away Alter's permission to trade from your vault, so no card trades.", fixText: "", fix: { kind: "none" }, numbers: {} });
    } else {
      out.push({ ...base, tokenSymbol: null, mistake: "Your agent is paused, so no card trades.", fixText: "If you didn't mean to pause it, resume it from your vault.", fix: { kind: "none" }, numbers: {} });
    }
  }
  return out.sort((a, b) => b.refusals - a.refusals || (b.lastAt > a.lastAt ? 1 : b.lastAt < a.lastAt ? -1 : 0));
}
