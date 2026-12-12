import { APPROVAL_LIFE_MS, CallSchema, OWNER_SELL_MAX_GAS, OWNER_SWAP_MAX_GAS } from "@alter/core";
import { formatUnits, parseEther, parseUnits } from "viem";
import type { ReviewCall } from "./describe-call";
import type { ApprovalRow } from "./types";
import { ethText, tokensText } from "./vault-calls";

/** When an ask stops being approvable: the api's expiresAt, else its creation time plus the 30 minutes every ask gets. */
export function approvalExpiry(a: Pick<ApprovalRow, "expiresAt" | "createdAt">): number {
  const at = a.expiresAt ? Date.parse(a.expiresAt) : NaN;
  return Number.isFinite(at) ? at : Date.parse(a.createdAt) + APPROVAL_LIFE_MS;
}

export interface ApprovalCall {
  call: ReviewCall;
  notes: { token: string; minOut: string; sold?: string };
}

/**
 * The exact owner call the agent proposed: the api's own `call` when it sends one, else rebuilt from the ask
 * (token, amountIn, the minimum output fixed when the ask was made). `decimals` is the token's, for a sale's size
 * and for naming the minimum; null when it could not be read (a sale then cannot be shown plainly).
 */
export function approvalCall(
  a: Pick<ApprovalRow, "call" | "minAmountOut" | "intent">,
  vaultId: string,
  decimals: number | null,
): { ok: true; value: ApprovalCall } | { ok: false; error: string } {
  const sell = a.intent.side === "sell";
  const token = a.intent.tokenOutSymbol ?? a.intent.tokenOut;
  let call: ReviewCall;
  if (a.call) {
    const parsed = CallSchema.safeParse(a.call);
    if (!parsed.success || (parsed.data.fn !== "ownerSwap" && parsed.data.fn !== "ownerSell")) return { ok: false, error: "Alter sent a request it can't show you plainly." };
    call = parsed.data;
  } else {
    if (!/^\d+$/.test(a.minAmountOut ?? "")) return { ok: false, error: "This ask has no minimum output, so it can't be shown plainly." };
    let amountIn: string;
    try {
      if (sell) {
        if (decimals === null || a.intent.tokenAmount == null) return { ok: false, error: "Alter could not read the stock's size, so the sale can't be shown plainly." };
        amountIn = parseUnits(String(a.intent.tokenAmount), decimals).toString();
      } else {
        amountIn = parseEther(String(a.intent.amountIn)).toString();
      }
    } catch {
      return { ok: false, error: "The amount of this ask can't be read." };
    }
    call = {
      contractId: vaultId,
      fn: sell ? "ownerSell" : "ownerSwap",
      args: [a.intent.tokenOut, amountIn, a.minAmountOut!],
      gas: sell ? OWNER_SELL_MAX_GAS : OWNER_SWAP_MAX_GAS,
      label: "",
    };
  }
  call = {
    ...call,
    label: sell
      ? `Sell ${tokensText(a.intent.tokenAmount ?? 0)} ${token} from your vault for about ${ethText(a.intent.amountIn)} ETH`
      : `Buy ${token} with ${ethText(a.intent.amountIn)} ETH from your vault`,
  };
  const min = BigInt(String(call.args[2]));
  return {
    ok: true,
    value: {
      call,
      notes: sell
        ? { token, minOut: `${formatUnits(min, 18)} ETH`, sold: `${tokensText(a.intent.tokenAmount ?? 0)} ${token}` }
        : { token, minOut: decimals === null ? `${min} of the smallest unit` : `${formatUnits(min, decimals)} ${token}` },
    },
  };
}
