import type { Call } from "./types";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

// Hedera bills at least 80% of the gas limit, so these sit just above what each call uses.
const GAS = { deposit: 100_000, withdraw: 100_000, setPaused: 100_000 } as const;

/** A decimal HBAR amount the user typed, checked: positive, at most 8 decimals. */
export function parseHbar(text: string): { hbar: string; value: number } | { error: string } {
  const t = text.trim();
  if (!t) return { error: "Type an amount." };
  const m = /^(\d+)(?:\.(\d*))?$/.exec(t);
  if (!m) return { error: "Use a plain number, like 2 or 0.5." };
  if ((m[2] ?? "").length > 8) return { error: "HBAR has at most 8 decimals." };
  const value = Number(t);
  if (!(value > 0)) return { error: "The amount must be more than 0." };
  return { hbar: `${m[1]}${m[2] ? `.${m[2]}` : ""}`, value };
}

/** "1.5" HBAR -> "150000000" tinybar, as the contract takes it. */
export function hbarToTinybarString(hbar: string): string {
  const [whole, frac = ""] = hbar.split(".");
  return (BigInt(whole) * 100_000_000n + BigInt(frac.padEnd(8, "0") || "0")).toString();
}

export const depositCall = (contractId: string, hbar: string): Call => ({
  contractId,
  fn: "deposit",
  args: [],
  gas: GAS.deposit,
  payableHbar: hbar,
  label: `Deposit ${hbar} HBAR into your vault`,
});

export const withdrawCall = (contractId: string, hbar: string): Call => ({
  contractId,
  fn: "withdraw",
  args: [hbarToTinybarString(hbar)],
  gas: GAS.withdraw,
  label: `Withdraw ${hbar} HBAR from your vault to your account`,
});

export const pauseCall = (contractId: string, paused: boolean): Call => ({
  contractId,
  fn: "setPaused",
  args: [paused],
  gas: GAS.setPaused,
  label: paused ? "Pause your vault: the agent cannot trade" : "Resume your vault: the agent can trade inside your limits",
});

/** HashScan wants "0.0.x-seconds-nanos"; wallets answer "0.0.x@seconds.nanos". */
export function txUrl(txId: string): string {
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(txId);
  const id = m ? `${m[1]}-${m[2]}-${m[3]}` : txId;
  return `https://hashscan.io/testnet/transaction/${id}`;
}

/** 2 -> "2", 2.5 -> "2.5", 0.123456789 -> "0.12345679". */
export function hbarText(n: number): string {
  if (!Number.isFinite(n)) return "–";
  // Never exponent notation: 0.00000001, not "1e-8".
  const fixed = n.toFixed(8);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/** A token amount for reading: thousands grouped, at most 4 decimals. 1234.56789 -> "1,234.5679". */
export function tokensText(n: number): string {
  if (!Number.isFinite(n)) return "–";
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/** Big-number form: thousands grouped, at most 4 decimals. */
export function hbarBig(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}
