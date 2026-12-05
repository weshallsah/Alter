// The market mover: a second testnet account that moves the SaucerSwap pool
// price with real swaps, so the demo has price moves to react to. Disclosed
// in the README. Used by seed-history and gate-run. TESTNET only.
import { AccountAllowanceApproveTransaction, TokenAssociateTransaction, type Client } from "@hashgraph/sdk";
import type { Abi } from "viem";
import {
  getAccount,
  getPool,
  getTokenBalance,
  hbarInForPriceRise,
  makeClient,
  requireEnv,
  routerAbi,
  routerAddress,
  sendContractTx,
  tokenInForPriceDrop,
  whbarAddress,
  type Address,
} from "@alter/chain";

export const GAS_BUY = 300_000;
export const GAS_SELL = 1_500_000;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 300);

export interface Move {
  txId: string;
  what: string;
}

export async function associate(client: Client, accountId: string, tokenId: string): Promise<void> {
  try {
    const res = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([tokenId]).execute(client);
    await res.getReceipt(client);
  } catch (err) {
    if (!String(err).includes("TOKEN_ALREADY_ASSOCIATED")) throw err;
  }
}

export async function createMover(tokenId: string) {
  const moverId = requireEnv("MARKET_MOVER_ACCOUNT_ID");
  const client = makeClient(moverId, requireEnv("MARKET_MOVER_KEY"));
  const info = await getAccount(moverId);
  const to = info.evm_address as Address;
  const { token } = await getPool(tokenId);
  const units = (n: bigint) => (Number(n) / 10 ** token.decimals).toFixed(2);
  const hbar = (n: bigint) => (Number(n) / 1e8).toFixed(4);
  let allowed = 0n;

  /** Let the router spend the mover's tokens, once per amount needed. */
  async function allow(amount: bigint) {
    if (allowed >= amount) return;
    const router = await getAccount(routerAddress());
    const res = await new AccountAllowanceApproveTransaction()
      .approveTokenAllowance(tokenId, moverId, router.account, Number(amount * 4n))
      .execute(client);
    await res.getReceipt(client);
    allowed = amount * 4n;
  }

  return {
    moverId,
    token,
    close: () => client.close(),
    tokenBalance: () => getTokenBalance(moverId, tokenId),
    hbarBalance: async () => BigInt((await getAccount(moverId)).balance.balance),

    /** Token units a drop of `percent` needs at the pool's current size. */
    async tokensForDrop(percent: number): Promise<bigint> {
      return tokenInForPriceDrop((await getPool(tokenId)).reserveToken, percent);
    },

    /** Sell the token so its price drops by about `percent`. */
    async dip(percent: number): Promise<Move> {
      const pool = await getPool(tokenId);
      const amountIn = tokenInForPriceDrop(pool.reserveToken, percent);
      const held = await getTokenBalance(moverId, tokenId);
      if (held < amountIn) throw new Error(`the market mover needs ${units(amountIn)} ${token.symbol} for a ${percent}% drop and holds ${units(held)}`);
      await allow(amountIn);
      allowed -= amountIn;
      const tx = await sendContractTx(client, routerAddress(), routerAbi as Abi, "swapExactTokensForETH", [amountIn, 1n, [token.address, whbarAddress()], to, deadline()], { gas: GAS_SELL });
      if (!tx.ok) throw new Error(`market mover sell failed: ${tx.status} ${tx.revert ?? ""}`);
      return { txId: tx.txId, what: `sells ${units(amountIn)} ${token.symbol} (price down ${percent}%)` };
    },

    /** Buy the token so its price rises by about `percent`. */
    async rise(percent: number): Promise<Move> {
      const pool = await getPool(tokenId);
      const amountIn = hbarInForPriceRise(pool.reserveHbar, percent);
      const tx = await sendContractTx(client, routerAddress(), routerAbi as Abi, "swapExactETHForTokens", [1n, [whbarAddress(), token.address], to, deadline()], { gas: GAS_BUY, payableTinybar: amountIn });
      if (!tx.ok) throw new Error(`market mover buy failed: ${tx.status} ${tx.revert ?? ""}`);
      return { txId: tx.txId, what: `buys with ${hbar(amountIn)} HBAR (price up ${percent.toFixed(2)}%)` };
    },

    /** Bring the price back up to `targetPrice`. Differences under 0.02% are left alone. */
    async restore(targetPrice: number): Promise<Move | null> {
      const pool = await getPool(tokenId);
      const percent = (targetPrice / pool.priceHbar - 1) * 100;
      return percent < 0.02 ? null : this.rise(percent);
    },
  };
}
export type Mover = Awaited<ReturnType<typeof createMover>>;
