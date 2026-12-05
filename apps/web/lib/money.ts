/** $12.08, $0.42, $0.0042 under a cent, $12,087 from ten thousand. */
export function formatUsd(n: number, opts: { sign?: boolean } = {}): string {
  if (!Number.isFinite(n)) return "–";
  const abs = Math.abs(n);
  const digits = abs === 0 ? 2 : abs < 0.01 ? 4 : abs >= 10_000 ? 0 : 2;
  const text = abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n < 0 ? "-" : opts.sign && n > 0 ? "+" : "";
  return `${sign}$${text}`;
}

/** HBAR to a USD string, or null while the rate is unknown. */
export const usdOf = (hbar: number, rate: number | null): string | null => (rate === null ? null : formatUsd(hbar * rate));
