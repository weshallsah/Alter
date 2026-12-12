import { formatEther, formatUnits, parseEther, parseUnits } from "viem";

export const ETH_DECIMALS = 18;
export const WEI_PER_ETH = 10n ** 18n;

/** Decimal places kept when a JS number becomes a bigint: past this a double only holds noise (amounts are numeric(20,8) in the database). */
const NUMBER_DIGITS = 12;

function decimalString(amount: number | string, digits: number): string {
  if (typeof amount === "string") {
    const text = amount.trim();
    if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`"${amount}" is not a plain decimal amount`);
    return text;
  }
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`${amount} is not a non-negative amount`);
  return amount.toFixed(digits);
}

/** Whole ETH (a number, or a decimal string for exactness) to wei. */
export const ethToWei = (eth: number | string): bigint => parseEther(decimalString(eth, NUMBER_DIGITS));

/** Wei to whole ETH as a JS number (display and card maths only; keep the bigint for anything sent on chain). */
export const weiToEth = (wei: bigint): number => Number(formatEther(wei));

/** A whole-token amount to the token's smallest unit. */
export const tokenToUnits = (amount: number | string, decimals: number): bigint =>
  parseUnits(decimalString(amount, Math.min(decimals, NUMBER_DIGITS)), decimals);

/** A token amount in its smallest unit to whole tokens as a JS number. */
export const unitsToToken = (units: bigint, decimals: number): number => Number(formatUnits(units, decimals));
