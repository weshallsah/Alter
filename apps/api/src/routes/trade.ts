import { idToAddress, type Address } from "@alter/chain";
import { canonicalTokenId, OWNER_SELL_MAX_GAS, OWNER_SWAP_MAX_GAS, safeTokenSymbol, sameTokenId, TokenIdSchema, type Call } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { schema } from "@alter/db";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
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

/** The worker ticks every few seconds; one not seen for this long is treated as down. */
export const WORKER_FRESH_MS = 60_000;
/** Most trades one owner may hand to the agent from the chat in a UTC day (the agent pays each fee). */
export const MAX_CHAT_ORDERS_PER_DAY = 30;

const { chatOrders, workerStatus } = schema;
type OrderRow = typeof chatOrders.$inferSelect;
const OPEN = ["pending", "sending", "unknown"] as const;

const presentOrder = (o: OrderRow) => ({
  id: o.id,
  side: o.side,
  tokenId: o.tokenId,
  tokenSymbol: o.tokenSymbol,
  amount: o.amount,
  status: o.status,
  txId: o.txId,
  error: o.error,
  createdAt: o.createdAt,
});

const ZERO_ADDRESS = /^0x0{40}$/i;
const startOfUtcDay = (now: Date) => new Date(Math.floor(now.getTime() / 86_400_000) * 86_400_000);

/**
 * A trade the owner asks for now, in the chat. Two ways to make it:
 * - the agent sends it from the vault with its own key after one tap (POST /trade/orders), when the vault's
 *   own limits let the agent: not paused, agent key set, within the per-trade limit and today's cap;
 * - otherwise the owner signs one ownerSwap (buy) or ownerSell (sell) in their own wallet (the calls below),
 *   since those limits bind the agent, not the owner.
 * Either way the vault refuses a token it does not allow, and the minimum output is the live quote less the
 * Charter's maximum slippage, so a price that moves too far reverts the trade instead of filling it.
 * The api signs nothing: an order is a row the worker picks up.
 */
export const tradeRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  async function readTrade(accountId: string, body: unknown) {
    const input = TradeInputSchema.parse(body);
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

    // Can the agent send it? The vault holds its key to these on chain; here they only pick the path.
    const hbarMoved = buy ? amountIn : quoted;
    const hb = (t: bigint) => fromUnits(t, 8);
    let agentReason: string | null = null;
    if (vault.moveCalls) agentReason = "Your funds are moving to a new vault, so the agent waits. You sign this one.";
    else if (ZERO_ADDRESS.test(wallet.agent)) agentReason = "You revoked the agent's key on your vault, so you sign this one.";
    else if (wallet.paused) agentReason = "Your vault is paused, so the agent can't trade. You sign this one.";
    else if (hbarMoved > wallet.perTradeLimit) {
      agentReason = `${hb(hbarMoved)} HBAR is over the agent's per-trade limit of ${hb(wallet.perTradeLimit)} HBAR, so you sign this one.`;
    } else if (wallet.spentToday + hbarMoved > wallet.dailyCap) {
      agentReason = `The agent has traded ${hb(wallet.spentToday)} of its ${hb(wallet.dailyCap)} HBAR for today, so you sign this one.`;
    } else {
      const [worker] = await db.select().from(workerStatus).limit(1);
      const fresh = worker && Date.now() - worker.lastTickAt.getTime() < WORKER_FRESH_MS && (worker.detail as { configured?: boolean }).configured !== false;
      if (!fresh) agentReason = "The agent isn't running just now, so you sign this one.";
    }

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
      input,
      tokenId,
      symbol,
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
      /** `can`: the agent may send this trade for the owner. Otherwise `reason` says why the owner signs it. */
      agent: agentReason === null ? { can: true as const } : { can: false as const, reason: agentReason },
    };
  }

  app.post("/trade/prepare", async (req) => {
    const t = await readTrade(requireAccount(deps, req), req.body);
    return { calls: t.calls, quote: t.quote, agent: t.agent };
  });

  /** Hand the trade to the agent. Checked again here, and again by the worker and by the vault. */
  app.post("/trade/orders", async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const db = requireDb(deps);
    const t = await readTrade(accountId, req.body);
    if (!t.agent.can) throw new HttpError(409, t.agent.reason);
    const [open] = await db
      .select({ id: chatOrders.id })
      .from(chatOrders)
      .where(and(eq(chatOrders.ownerAccountId, accountId), inArray(chatOrders.status, [...OPEN])))
      .limit(1);
    if (open) throw new HttpError(409, "The agent is still sending your last trade. Wait for it to finish.");
    const [today] = await db
      .select({ n: count() })
      .from(chatOrders)
      .where(and(eq(chatOrders.ownerAccountId, accountId), gte(chatOrders.createdAt, startOfUtcDay(new Date()))));
    if ((today?.n ?? 0) >= MAX_CHAT_ORDERS_PER_DAY) {
      throw new HttpError(429, `The agent has sent ${MAX_CHAT_ORDERS_PER_DAY} chat trades for you today. Sign this one yourself, or try tomorrow (UTC).`);
    }
    let row: OrderRow | undefined;
    try {
      [row] = await db
        .insert(chatOrders)
        .values({ ownerAccountId: accountId, side: t.input.side, tokenId: t.tokenId, tokenSymbol: t.symbol, amount: t.input.amount })
        .returning();
    } catch (err) {
      // The unique index on open orders: two taps at once.
      if ((err as { code?: string }).code === "23505" || (err as { cause?: { code?: string } }).cause?.code === "23505") {
        throw new HttpError(409, "The agent is still sending your last trade. Wait for it to finish.");
      }
      throw err;
    }
    return reply.status(201).send({ order: presentOrder(row!), quote: t.quote });
  });

  app.get<{ Params: { id: string } }>("/trade/orders/:id", async (req) => {
    const accountId = requireAccount(deps, req);
    const id = z.string().uuid().parse(req.params.id);
    const [row] = await requireDb(deps)
      .select()
      .from(chatOrders)
      .where(and(eq(chatOrders.id, id), eq(chatOrders.ownerAccountId, accountId)))
      .orderBy(desc(chatOrders.createdAt))
      .limit(1);
    if (!row) throw new HttpError(404, "No such trade.");
    return { order: presentOrder(row) };
  });
};
