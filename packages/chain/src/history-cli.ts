// Read-only check of the history reader. Never signs anything.
//   pnpm --filter @alter/chain exec tsx src/history-cli.ts <accountId> <network> [--sample]
import { NetworkSchema } from "@alter/core";
import { getHistory } from "./history.js";

const [accountId, networkArg, ...flags] = process.argv.slice(2);
const network = NetworkSchema.safeParse(networkArg);
if (!accountId || !/^0\.0\.\d+$/.test(accountId) || !network.success) {
  console.error("usage: history-cli <accountId 0.0.x> <testnet|mainnet> [--sample]");
  process.exit(2);
}

try {
  const h = await getHistory(accountId, network.data, { sample: flags.includes("--sample") });
  const first = h.trades[0];
  const last = h.trades[h.trades.length - 1];
  const line = (t: typeof first) => (t ? `${t.ts} ${t.amountIn} ${t.tokenIn} -> ${t.amountOut} ${t.tokenOut} (${t.txId})` : "-");
  console.log(`source:       ${h.source}${h.label ? ` (${h.label})` : ""}`);
  console.log(`account:      ${accountId} on ${network.data}`);
  console.log(`trades:       ${h.trades.length}`);
  console.log(`first trade:  ${line(first)}`);
  console.log(`last trade:   ${line(last)}`);
  console.log(`price period: ${h.from} to ${h.to}`);
  for (const [tokenId, points] of Object.entries(h.pricesByToken)) {
    const a = points[0];
    const b = points[points.length - 1];
    console.log(`prices ${tokenId}: ${points.length} points`);
    if (a && b) console.log(`  first ${a.at} ${a.price} HBAR, last ${b.at} ${b.price} HBAR`);
  }
  if (h.note) console.log(`note:         ${h.note}`);
} catch (err) {
  console.error(`history read failed: ${(err as Error).message}`);
  process.exit(1);
}
