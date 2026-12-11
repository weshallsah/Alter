import { parseEther } from "viem";
import type { Call } from "./types";
import { basescanTx } from "./wallet/config";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const GAS = { deposit: 100_000, withdraw: 100_000, setPaused: 100_000 } as const;

/** A decimal ETH amount the user typed, checked: positive, at most 18 decimals. */
export function parseEth(text: string): { eth: string; value: number } | { error: string } {
  const t = text.trim();
  if (!t) return { error: "Type an amount." };
  const m = /^(\d+)(?:\.(\d*))?$/.exec(t);
  if (!m) return { error: "Use a plain number, like 0.01 or 0.5." };
  if ((m[2] ?? "").length > 18) return { error: "ETH has at most 18 decimals." };
  const value = Number(t);
  if (!(value > 0)) return { error: "The amount must be more than 0." };
  return { eth: `${m[1]}${m[2] ? `.${m[2]}` : ""}`, value };
}

/** "1.5" ETH -> "1500000000000000000" wei, as the contract takes it. */
export function ethToWeiString(eth: string): string {
  return parseEther(eth).toString();
}

export const depositCall = (contractId: string, eth: string): Call => ({
  contractId,
  fn: "deposit",
  args: [],
  gas: GAS.deposit,
  payableEth: eth,
  label: `Deposit ${eth} ETH into your vault`,
});

export const withdrawCall = (contractId: string, eth: string): Call => ({
  contractId,
  fn: "withdraw",
  args: [ethToWeiString(eth)],
  gas: GAS.withdraw,
  label: `Withdraw ${eth} ETH from your vault to your account`,
});

export const pauseCall = (contractId: string, paused: boolean): Call => ({
  contractId,
  fn: "setPaused",
  args: [paused],
  gas: GAS.setPaused,
  label: paused ? "Pause your vault: the agent cannot trade" : "Resume your vault: the agent can trade inside your limits",
});

/** The Basescan page of a transaction hash. */
export function txUrl(txId: string): string {
  return basescanTx(txId);
}

/** 2 -> "2", 2.5 -> "2.5", 0.123456789 -> "0.12345679". Eight decimals, never exponent notation. */
export function ethText(n: number): string {
  if (!Number.isFinite(n)) return "–";
  const fixed = n.toFixed(8);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/** A token amount for reading: thousands grouped, at most 4 decimals. 1234.56789 -> "1,234.5679". */
export function tokensText(n: number): string {
  if (!Number.isFinite(n)) return "–";
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/** Big-number form: thousands grouped, at most 4 decimals. */
export function ethBig(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}
