// Move the price of the testnet SaucerSwap V1 HBAR/token pool by about a given
// percent, with one real swap from the MARKET_MOVER account. TESTNET only.
//
//   pnpm --filter @alter/scripts market-mover 1        token price up ~1% (buys the token with HBAR)
//   pnpm --filter @alter/scripts market-mover -1       token price down ~1% (sells the token for HBAR)
//   pnpm --filter @alter/scripts market-mover 1 0.0.x  another token (default: SAUCE_TOKEN_ID)
//
// This is the disclosed second account that induces the price move in the demo.
// It is not part of the agent, and the agent does not know when it will run.
import { AccountAllowanceApproveTransaction, TokenAssociateTransaction } from "@hashgraph/sdk";
import type { Abi } from "viem";
import {
  getAccount,
  getPool,
  getTokenBalance,
  hashscanTx,
  hbarInForPriceRise,
  makeClient,
  requireEnv,
  routerAbi,
  routerAddress,
  sendContractTx,
  tokenInForPriceDrop,
  whbarAddress,
} from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";
import { fail } from "./env-file.js";

loadRootEnv();
const percent = Number(process.argv[2]);
const tokenId = process.argv[3] ?? requireEnv("SAUCE_TOKEN_ID");
if (!Number.isFinite(percent) || percent === 0 || Math.abs(percent) > 20) {
  fail("market-mover", "usage: market-mover <percent> [tokenId]   percent between -20 and 20, not 0");
}

const moverId = requireEnv("MARKET_MOVER_ACCOUNT_ID");
const client = makeClient(moverId, requireEnv("MARKET_MOVER_KEY"));
const hbar = (tinybar: bigint) => (Number(tinybar) / 1e8).toFixed(4);

try {
  const mover = await getAccount(moverId);
  const before = await getPool(tokenId);
  const { token } = before;
  const units = (n: bigint) => (Number(n) / 10 ** token.decimals).toFixed(4);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
  console.log(`pool before: 1 ${token.symbol} = ${before.priceHbar.toFixed(8)} HBAR`);

  // The mover must be associated with the token to receive or hold it.
  const associated = (mover.balance.tokens ?? []).some((t) => t.token_id === tokenId) ||
    (await getTokenBalance(moverId, tokenId)) > 0n;
  if (!associated) {
    try {
      const res = await new TokenAssociateTransaction().setAccountId(moverId).setTokenIds([tokenId]).execute(client);
      await res.getReceipt(client);
      console.log(`associated ${moverId} with ${token.symbol}`);
    } catch (err) {
      if (!String(err).includes("TOKEN_ALREADY_ASSOCIATED")) throw err;
    }
  }

  let outcome;
  if (percent > 0) {
    const amountIn = hbarInForPriceRise(before.reserveHbar, percent);
    const balance = BigInt(mover.balance.balance);
    if (amountIn + 200_000_000n > balance) {
      fail("market-mover", `a +${percent}% move needs about ${hbar(amountIn)} HBAR; ${moverId} has ${hbar(balance)}. Fund it: pnpm --filter @alter/scripts fund MARKET_MOVER <hbar>`);
    }
    console.log(`buying ${token.symbol} with ${hbar(amountIn)} HBAR`);
    outcome = await sendContractTx(
      client,
      routerAddress(),
      routerAbi as Abi,
      "swapExactETHForTokens",
      [1n, [whbarAddress(), token.address], mover.evm_address, deadline],
      { gas: 1_000_000, payableTinybar: amountIn },
    );
  } else {
    const amountIn = tokenInForPriceDrop(before.reserveToken, -percent);
    const held = await getTokenBalance(moverId, tokenId);
    if (amountIn > held) {
      fail("market-mover", `a ${percent}% move needs about ${units(amountIn)} ${token.symbol}; ${moverId} holds ${units(held)}. Run a positive move first to buy some.`);
    }
    console.log(`selling ${units(amountIn)} ${token.symbol}`);
    const router = await getAccount(routerAddress());
    const approve = await new AccountAllowanceApproveTransaction()
      .approveTokenAllowance(tokenId, moverId, router.account, Number(amountIn))
      .execute(client);
    await approve.getReceipt(client);
    outcome = await sendContractTx(
      client,
      routerAddress(),
      routerAbi as Abi,
      "swapExactTokensForETH",
      [amountIn, 1n, [token.address, whbarAddress()], mover.evm_address, deadline],
      { gas: 1_500_000 },
    );
  }

  console.log(`swap: ${outcome.status} ${outcome.revert ?? ""}\n  ${hashscanTx(outcome.txId)}`);
  if (!outcome.ok) process.exit(1);

  await new Promise((r) => setTimeout(r, 5000));
  const after = await getPool(tokenId);
  const moved = ((after.priceHbar - before.priceHbar) / before.priceHbar) * 100;
  console.log(`pool after:  1 ${token.symbol} = ${after.priceHbar.toFixed(8)} HBAR (${moved >= 0 ? "+" : ""}${moved.toFixed(3)}%)`);
} finally {
  client.close();
}
