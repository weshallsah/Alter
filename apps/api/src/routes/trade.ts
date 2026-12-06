import { idToAddress, type Address } from "@alter/chain";
import { canonicalTokenId, OWNER_SELL_MAX_GAS, OWNER_SWAP_MAX_GAS, safeTokenSymbol, sameTokenId, TokenIdSchema, type Call } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { latestCharter, requireSellingVault, requireVault } from "../vaults.js";

/** Slippage used when the owner has no Charter yet: 1%. */
const DEFAULT_SLIPPAGE_BPS = 100;

const TradeInputSchema = z.object({
  side: z.enum(["buy", "sell"]),
  tokenId: TokenIdSchema,
  /** HBAR to spend on a buy; tokens to sell on a sell. A decimal string, so nothing is rounded on the way. */
  amount: z.string().regex(/^\d+(\.\d+)?$/, "Give the amount as a plain number, like 2 or 0.5."),
});
export type TradeInput = z.infer<typeof TradeInputSchema>;

/** "1.5" with 8 decimals -> 150000000n, without floating point. Null when it has more decimals than the unit. */
export function toUnits(amount: string, decimals: number): bigint | null {
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** 150000000n with 8 decimals -> "1.5". */
export function fromUnits(units: bigint, decimals: number): string {
  const s = units.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * A trade the owner asks for now, in the chat: one ownerSwap (buy) or ownerSell (sell) on their own vault,
 * which they review and sign in their own wallet. The api signs nothing and the agent is not involved.
 * The vault still refuses a token it does not allow; the per-trade limit, the daily cap and the pause bind
 * the agent, not the owner, so they do not apply here. The minimum output is the live quote less the
 * Charter's maximum slippage, so a price that moves too far reverts the trade instead of filling it.
 */
export const tradeRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  app.post("/trade/prepare", async (req) => {
    const accountId = requireAccount(deps, req);
    const input = TradeInputSchema.parse(req.body);
    const tokenId = canonicalTokenId(input.tokenId);
    const db = requireDb(deps);
    const vault = await requireVault(db, accountId);
    const charter = await latestCharter(db, accountId);
    if (charter?.bannedTokens.some((t) => sameTokenId(t, tokenId))) {
      throw new HttpError(409, `Your Charter bans ${tokenId}, so Alter won't trade it. Change your Charter first.`);
    }
    if (input.side === "sell") await requireSellingVault(vault, chain.vaultVersion);

    const token = await chain.getToken(tokenId).catch(() => {
      throw new HttpError(400, `Token ${tokenId} was not found on Hedera.`);
    });
    const symbol = safeTokenSymbol(token.symbol, tokenId);
    const address = vault.address as Address;
    if (!(await chain.isTokenAllowed(address, idToAddress(tokenId)))) {
      throw new HttpError(409, `${symbol} isn't allowed in your vault yet. Allow it first, then trade.`);
    }

    const buy = input.side === "buy";
    const amountIn = toUnits(input.amount, buy ? 8 : token.decimals);
    if (amountIn === null) throw new HttpError(400, `${buy ? "HBAR" : symbol} has at most ${buy ? 8 : token.decimals} decimals.`);
    if (amountIn <= 0n) throw new HttpError(400, "The amount must be more than 0.");

    const wallet = await chain.readWallet(address);
    const held = buy ? wallet.balance : (wallet.tokens.find((t) => sameTokenId(t.tokenId, tokenId))?.balance ?? 0n);
    if (amountIn > held) {
      throw new HttpError(409, `Your vault holds ${fromUnits(held, buy ? 8 : token.decimals)} ${buy ? "HBAR" : symbol}, less than ${input.amount}.`);
    }

    let quoted: bigint;
    try {
      quoted = await chain.quote(input.side, tokenId, amountIn);
    } catch (err) {
      throw new HttpError(503, `No price for ${symbol} on SaucerSwap just now (${err instanceof Error ? err.message : String(err)}).`);
    }
    if (quoted <= 0n) throw new HttpError(409, `SaucerSwap would give nothing for this ${input.side}. Try a bigger amount.`);
    const slippageBps = charter?.maxSlippageBps ?? DEFAULT_SLIPPAGE_BPS;
    const minOut = (quoted * BigInt(10_000 - slippageBps)) / 10_000n;
    const outDecimals = buy ? token.decimals : 8;
    const outUnit = buy ? symbol : "HBAR";

    const call: Call = {
      contractId: vault.contractId,
      fn: buy ? "ownerSwap" : "ownerSell",
      args: [idToAddress(tokenId), amountIn.toString(), minOut.toString()],
      gas: buy ? OWNER_SWAP_MAX_GAS : OWNER_SELL_MAX_GAS,
      label: buy
        ? `Buy ${symbol} with ${input.amount} HBAR from your vault, for at least ${fromUnits(minOut, outDecimals)} ${outUnit}`
        : `Sell ${input.amount} ${symbol} from your vault, for at least ${fromUnits(minOut, outDecimals)} HBAR`,
    };
    return {
      calls: [call],
      quote: {
        side: input.side,
        tokenId,
        symbol,
        amountIn: input.amount,
        expectedOut: fromUnits(quoted, outDecimals),
        minOut: fromUnits(minOut, outDecimals),
        outUnit,
        slippageBps,
      },
    };
  });
};
