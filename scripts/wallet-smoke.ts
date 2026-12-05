// Smoke test against the deployed AlterVault on TESTNET, signed by the agent:
//   1. a real swap inside the limits (HBAR -> SAUCE on SaucerSwap), expected to succeed
//   2. a swap above the per-trade limit, expected to revert on-chain
//
//   pnpm --filter @alter/scripts wallet-smoke [hbarAmount]
import {
  getToken,
  hashscanTx,
  makeClient,
  minOutForSlippage,
  quoteHbarToToken,
  readWallet,
  requireEnv,
  sendWalletTx,
  type Address,
} from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";

loadRootEnv();
const wallet = requireEnv("SMART_WALLET_ADDRESS") as Address;
const token = await getToken(requireEnv("SAUCE_TOKEN_ID"));
const amountIn = BigInt(Math.round(Number(process.argv[2] ?? "1") * 1e8));

const client = makeClient(requireEnv("AGENT_ACCOUNT_ID"), requireEnv("AGENT_KEY"));
try {
  const before = await readWallet(wallet);
  console.log(`wallet ${before.contractId}: ${Number(before.balance) / 1e8} HBAR, per-trade limit ${Number(before.perTradeLimit) / 1e8}, daily cap ${Number(before.dailyCap) / 1e8}, spent today ${Number(before.spentToday) / 1e8}`);

  const quote = await quoteHbarToToken(amountIn, token.address);
  const minOut = minOutForSlippage(quote, 100);
  const ok = await sendWalletTx(client, wallet, "swap", [token.address, amountIn, minOut]);
  console.log(`1. swap ${Number(amountIn) / 1e8} HBAR -> ${token.symbol} (quote ${Number(quote) / 10 ** token.decimals}): ${ok.status} ${ok.revert ?? ""}\n   ${hashscanTx(ok.txId)}`);

  const over = before.perTradeLimit + 1n;
  const bad = await sendWalletTx(client, wallet, "swap", [token.address, over, 1n]);
  console.log(`2. swap ${Number(over) / 1e8} HBAR (above the per-trade limit): ${bad.status} ${bad.revert ?? ""}\n   ${hashscanTx(bad.txId)}`);

  const after = await readWallet(wallet);
  console.log(`after: ${Number(after.balance) / 1e8} HBAR, spent today ${Number(after.spentToday) / 1e8}, tokens ${JSON.stringify(after.tokens.map((t) => [t.tokenId, t.balance.toString()]))}`);
  if (!ok.ok || bad.ok) process.exitCode = 1;
} finally {
  client.close();
}
