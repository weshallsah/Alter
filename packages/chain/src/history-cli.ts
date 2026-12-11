// Read-only check of the history reader. Never signs anything.
//   pnpm --filter @alter/chain exec tsx src/history-cli.ts <vault address> [--sample]
import { getHistory } from "./history.js";
import { loadRootEnv } from "./node-env.js";

loadRootEnv();
const [vault, ...flags] = process.argv.slice(2);
if (!vault || !/^0x[0-9a-fA-F]{40}$/.test(vault)) {
  console.error("usage: history-cli <vault address 0x...> [--sample]");
  process.exit(2);
}

try {
  const h = await getHistory(vault.toLowerCase() as `0x${string}`, { sample: flags.includes("--sample") });
  const first = h.trades[0];
  const last = h.trades[h.trades.length - 1];
  const line = (t: typeof first) => (t ? `${t.ts} ${t.amountIn} ${t.tokenIn} -> ${t.amountOut} ${t.tokenOut} (${t.txId})` : "-");
  console.log(`source:       ${h.source}${h.label ? ` (${h.label})` : ""}`);
  console.log(`vault:        ${vault}`);
  console.log(`trades:       ${h.trades.length}`);
  console.log(`first trade:  ${line(first)}`);
  console.log(`last trade:   ${line(last)}`);
  console.log(`price period: ${h.from} to ${h.to}`);
  for (const [tokenId, points] of Object.entries(h.pricesByToken)) {
    const a = points[0];
    const b = points[points.length - 1];
    console.log(`prices ${tokenId}: ${points.length} points`);
    if (a && b) console.log(`  first ${a.at} ${a.price} ETH, last ${b.at} ${b.price} ETH`);
  }
  if (h.note) console.log(`note:         ${h.note}`);
} catch (err) {
  console.error(`history read failed: ${(err as Error).message}`);
  process.exit(1);
}
