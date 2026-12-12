"use client";

/**
 * USD per ETH, or null. Alter has no USD source on Base Sepolia (testnet ETH has no market price, and no new
 * service is added), so this is always null and every view falls back to ETH. Kept as one hook so a later price
 * source plugs in at one place.
 */
export function useUsdRate(): number | null {
  return null;
}

/** "$12.08", and small amounts to two significant figures ("$0.0085"). */
export function usdText(usd: number): string {
  if (!Number.isFinite(usd)) return "–";
  if (usd === 0) return "$0";
  if (Math.abs(usd) < 0.01) return `$${Number(usd.toPrecision(2))}`;
  return usd.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
