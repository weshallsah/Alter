import { basescanTx, ethToWei, tokenToUnits, unitsToToken, type Address } from "@alter/chain";
import { ApprovalInputSchema, CALL_GAS_CAPS, renderCard, safeTokenSymbol, type Call } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq, gt, lte, ne, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf, type ChainOps, type TxDetails } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, type VaultRow } from "../vaults.js";
import { clearStatusCache } from "./status.js";

const { approvals, cards, intents } = schema;

/** 4-byte selectors of ownerSwap(address,uint256,uint256) and ownerSell(address,uint256,uint256). */
const SELECTORS = { "0x55635d16": "ownerSwap", "0x7ecd03fa": "ownerSell" } as const;

/** The (token, amountIn, minOut) words of a call to ownerSwap / ownerSell, or null when `input` is neither. */
export function decodeOwnerCall(input: string): { fn: "ownerSwap" | "ownerSell"; token: string; amountIn: bigint; minOut: bigint } | null {
  const fn = (SELECTORS as Record<string, "ownerSwap" | "ownerSell">)[input.slice(0, 10).toLowerCase()];
  const words = input.slice(10);
  if (!fn || !/^[0-9a-fA-F]{192}$/.test(words.slice(0, 192)) || words.length < 192) return null;
  const word = (i: number) => words.slice(i * 64, i * 64 + 64);
  if (!/^0{24}/.test(word(0))) return null;
  return { fn, token: `0x${word(0).slice(24)}`.toLowerCase(), amountIn: BigInt(`0x${word(1)}`), minOut: BigInt(`0x${word(2)}`) };
}
const ParamsSchema = z.object({ id: z.uuid() });
const QuerySchema = z.object({ status: z.enum(["pending", "approved", "rejected", "expired", "all"]).default("pending") });
/** Reads while the node catches up with a transaction the browser just sent. */
const TX_CHECKS = 6;
const TX_CHECK_GAP_MS = 1500;

type ApprovalRow = typeof approvals.$inferSelect;
type IntentRow = typeof intents.$inferSelect;

/** An ask past its expiry is shown as "expired", whatever its stored status. */
export const isExpired = (a: Pick<ApprovalRow, "status" | "expiresAt">, now = new Date()) => a.status === "pending" && a.expiresAt.getTime() <= now.getTime();
const statusOf = (a: ApprovalRow, now: Date) => (isExpired(a, now) ? ("expired" as const) : a.status);

/** What the owner's wallet must send for an ask: ownerSwap (a buy, from the vault's ETH) or ownerSell (a sale). */
export interface OwnerCall {
  fn: "ownerSwap" | "ownerSell";
  token: Address;
  /** Wei for a buy; the token's smallest unit for a sale. */
  amountIn: bigint;
  /** The least the swap may return: token units for a buy, wei for a sale. */
  minOut: bigint;
}

export async function ownerCallOf(intent: IntentRow, approval: ApprovalRow, chain: Pick<ChainOps, "getToken">): Promise<{ call: OwnerCall; symbol: string; decimals: number }> {
  const token = await chain.getToken(intent.tokenOut);
  const sell = intent.side === "sell";
  if (sell && intent.tokenAmount === null) throw new Error("the sale has no stock amount");
  return {
    call: {
      fn: sell ? "ownerSell" : "ownerSwap",
      token: token.address,
      amountIn: sell ? tokenToUnits(intent.tokenAmount!, token.decimals) : ethToWei(intent.amountIn),
      minOut: BigInt(approval.minAmountOut),
    },
    symbol: safeTokenSymbol(token.symbol, intent.tokenOut),
    decimals: token.decimals,
  };
}

/** The Call the browser sends from the owner's wallet for this ask, ready for the review tray. */
export function callFor(vault: VaultRow, o: OwnerCall, symbol: string, decimals: number): Call {
  const buy = o.fn === "ownerSwap";
  const minText = buy ? `${unitsToToken(o.minOut, decimals)} ${symbol}` : `${unitsToToken(o.minOut, 18)} ETH`;
  return {
    contractId: vault.address,
    fn: o.fn,
    args: [o.token, o.amountIn.toString(), o.minOut.toString()],
    gas: CALL_GAS_CAPS[o.fn],
    label: buy
      ? `Approve: buy ${symbol} with ${unitsToToken(o.amountIn, 18)} ETH from your vault, for at least ${minText}`
      : `Approve: sell ${unitsToToken(o.amountIn, decimals)} ${symbol} from your vault, for at least ${minText}`,
  };
}

/** What is wrong with a transaction the owner says approves this ask, or null when it is exactly that call. Pure. */
export function txProblem(tx: TxDetails, owner: string, vault: string, o: OwnerCall, decimals: number): string | null {
  if (tx.from.toLowerCase() !== owner.toLowerCase()) return "That transaction was not sent from your wallet.";
  if (!tx.to || tx.to.toLowerCase() !== vault.toLowerCase()) return "That transaction was not sent to your vault.";
  if (tx.status === "reverted") return "That transaction failed on chain, so nothing was traded. You can approve again.";
  if (tx.status !== "success") return "That transaction is not confirmed yet. Wait for it to land, then try again.";
  const decoded = decodeOwnerCall(tx.input);
  if (!decoded) return "That transaction is not an ownerSwap or ownerSell call on your vault.";
  if (decoded.fn !== o.fn) return `That transaction is not ${o.fn}, the call this request asks for.`;
  const { token, amountIn, minOut } = decoded;
  if (token !== o.token.toLowerCase()) return "That transaction trades a different stock than this request.";
  // The request's amount is stored with 8 decimals; a token with more decimals is compared at that precision.
  const tolerance = o.fn === "ownerSwap" ? 10n ** 10n : 10n ** BigInt(Math.max(0, decimals - 8));
  const diff = amountIn > o.amountIn ? amountIn - o.amountIn : o.amountIn - amountIn;
  if (diff > tolerance) return "That transaction uses a different amount than this request.";
  if (minOut !== o.minOut) return "That transaction uses a different minimum output than this request.";
  return null;
}

export const approvalRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  /** The transaction the owner's wallet sent, once the node shows it with a receipt; waits a little for it. */
  async function readTx(hash: string): Promise<TxDetails | null> {
    let tx: TxDetails | null = null;
    for (let i = 0; i < TX_CHECKS && (!tx || tx.status === null); i++) {
      if (i > 0) await sleep(TX_CHECK_GAP_MS);
      try {
        tx = await chain.transaction(hash);
      } catch (err) {
        app.log.warn(err);
        if (i === TX_CHECKS - 1) throw new HttpError(502, "Could not read your transaction from Base Sepolia just now. Try again.");
      }
    }
    return tx;
  }

  /**
   * Above-limit trades the agent is asking this user about. A pending ask past its expiry reads as "expired" and
   * is not in the default (pending) list. While an ask is open, `call` is exactly what the owner's wallet sends.
   */
  app.get("/approvals", async (req) => {
    const accountId = requireAccount(deps, req);
    const { status } = QuerySchema.parse(req.query);
    const db = requireDb(deps);
    const now = new Date();
    const mine = eq(approvals.ownerAccountId, accountId);
    const filter: SQL | undefined =
      status === "all"
        ? mine
        : status === "pending"
          ? and(mine, eq(approvals.status, "pending"), gt(approvals.expiresAt, now))
          : status === "expired"
            ? and(mine, eq(approvals.status, "pending"), lte(approvals.expiresAt, now))
            : and(mine, eq(approvals.status, status));
    const rows = await db
      .select({ approval: approvals, intent: intents, card: cards })
      .from(approvals)
      .innerJoin(intents, eq(approvals.intentId, intents.id))
      .innerJoin(cards, eq(intents.cardId, cards.id))
      .where(filter)
      .orderBy(desc(approvals.createdAt))
      .limit(50);
    const vault = rows.some((r) => r.approval.status === "pending") ? await findVault(db, accountId) : null;
    return {
      approvals: await Promise.all(
        rows.map(async ({ approval, intent, card }) => {
          const state = statusOf(approval, now);
          let call: Call | null = null;
          if (state === "pending" && vault) {
            try {
              const o = await ownerCallOf(intent, approval, chain);
              call = callFor(vault, o.call, o.symbol, o.decimals);
            } catch (err) {
              app.log.warn(err);
            }
          }
          return {
            ...approval,
            status: state,
            txUrl: approval.txId ? basescanTx(approval.txId) : null,
            call,
            intent: {
              id: intent.id,
              side: intent.side ?? "buy",
              tokenOut: intent.tokenOut,
              tokenOutSymbol: intent.tokenOutSymbol,
              amountIn: intent.amountIn,
              tokenAmount: intent.tokenAmount,
              reason: intent.reason,
            },
            card: { id: card.id, sentence: renderCard(card, intent.tokenOutSymbol ?? undefined) },
          };
        }),
      ),
    };
  });

  /**
   * Record the owner's answer to an ask. Reject: nothing is traded. Approve: the browser has already sent the
   * `call` of GET /approvals (ownerSwap or ownerSell) from the owner's wallet and posts its hash as `txId`; it is
   * recorded only when that transaction succeeded on chain, from the owner to the vault, with exactly the
   * token, amount and minimum output the agent proposed.
   */
  app.post("/approvals/:id", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = ParamsSchema.parse(req.params);
    const { approved, note, txId } = ApprovalInputSchema.parse(req.body);
    const db = requireDb(deps);

    const mine = and(eq(approvals.id, id), eq(approvals.ownerAccountId, accountId));
    const [found] = await db.select({ approval: approvals, intent: intents }).from(approvals).innerJoin(intents, eq(approvals.intentId, intents.id)).where(mine);
    if (!found) throw new HttpError(404, "No approval with that ID.");
    const now = new Date();
    if (found.approval.status !== "pending") throw new HttpError(409, `This request was already ${found.approval.status}.`);
    let txStatus: string | null = null;
    if (approved) {
      if (isExpired(found.approval, now)) throw new HttpError(409, "This request expired, so it can no longer be approved. The agent will ask again if the card fires again.");
      if (!txId) throw new HttpError(400, "Send the hash of the ownerSwap or ownerSell transaction your wallet sent.");
      const vault = await findVault(db, accountId);
      if (!vault) throw new HttpError(409, "Make your vault first.");
      const [reused] = await db.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.txId, txId), ne(approvals.id, id))).limit(1);
      if (reused) throw new HttpError(409, "That transaction already approved another request.");
      let o;
      try {
        o = await ownerCallOf(found.intent, found.approval, chain);
      } catch (err) {
        app.log.warn(err);
        throw new HttpError(502, "Could not read the stock of this request from Base Sepolia just now. Try again.");
      }
      const tx = await readTx(txId);
      if (!tx) throw new HttpError(409, "Base Sepolia does not show that transaction yet. If you sent it, try again in a few seconds.");
      const problem = txProblem(tx, accountId, vault.address, o.call, o.decimals);
      if (problem) throw new HttpError(409, problem);
      // The result as the receipt records it (the transaction is known to have succeeded).
      const result = await chain.transactionResult(txId).catch(() => null);
      txStatus = result?.status ?? tx.status;
    }

    const [row] = await db
      .update(approvals)
      .set(
        approved
          ? { status: "approved", note: note ?? null, txId: txId!, txStatus, decidedAt: now }
          : { status: "rejected", note: note ?? null, decidedAt: now },
      )
      .where(and(mine, eq(approvals.status, "pending"), approved ? gt(approvals.expiresAt, now) : sql`true`))
      .returning();
    if (!row) throw new HttpError(409, "This request was already answered or has expired.");
    clearStatusCache(accountId);
    return { approval: { ...row, txUrl: row.txId ? basescanTx(row.txId) : null } };
  });
};
