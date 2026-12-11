import { formatEther } from "viem";
import type { Call } from "./types";

/** A call as the review shows it; `fn` is open so an approval's decoded call (ownerSwap, ownerSell) fits too. */
export type ReviewCall = Omit<Call, "fn"> & { fn: string };

export interface CallRow {
  label: string;
  value: string;
  mono?: boolean;
}

/** Wei (a whole-number string) as "0.0001 ETH", exact (no floating point). */
export const eth = (wei: string) => `${formatEther(BigInt(wei))} ETH`;
const grouped = (n: number) => n.toLocaleString("en-US");

/** The exact values a call signs, as rows for the review (spec D5). `notes` add plain names beside raw values. */
export function describeCall(call: ReviewCall, notes: { token?: string; minOut?: string; sold?: string } = {}): { rows: CallRow[]; signature: string } {
  const a = call.args;
  const rows: CallRow[] = [];
  const token = (v: unknown) => ({ label: "Token", value: notes.token ? `${String(v)} (${notes.token})` : String(v), mono: true });
  switch (call.fn) {
    case "setPaused":
      rows.push({ label: "Paused", value: a[0] === true ? "Yes" : "No" });
      break;
    case "setLimits":
      rows.push({ label: "Per trade", value: eth(String(a[0])) }, { label: "Per day", value: eth(String(a[1])) });
      break;
    case "setTokenAllowed":
      rows.push(token(a[0]), { label: "Allowed", value: a[1] === true ? "Yes" : "No" });
      break;
    case "withdraw":
      rows.push({ label: "Amount", value: eth(String(a[0])) });
      break;
    case "deposit":
      rows.push({ label: "Sends", value: `${call.payableEth ?? "0"} ETH` });
      break;
    case "setAgent":
      rows.push({ label: "Agent", value: String(a[0]), mono: true });
      break;
    case "ownerSwap":
      rows.push(token(a[0]), { label: "Spends", value: eth(String(a[1])) }, { label: "Receives at least", value: notes.minOut ?? String(a[2]) });
      break;
    case "withdrawToken":
      rows.push(token(a[0]), { label: "Amount", value: `${String(a[1])} of the smallest unit` }, { label: "To", value: "Your account" });
      break;
    case "depositToken":
      rows.push(token(a[0]), { label: "Amount", value: `${String(a[1])} of the smallest unit` }, { label: "From", value: "Your account" });
      break;
    case "ownerSell":
      rows.push(token(a[0]), { label: "Sells", value: notes.sold ?? `${String(a[1])} of the smallest unit` }, { label: "Receives at least", value: eth(String(a[2])) });
      break;
  }
  rows.push({ label: "Gas limit", value: grouped(call.gas) });
  // A token deposit is an ERC-20 transfer on the token, into the vault.
  if (call.fn === "depositToken") return { rows, signature: `transfer(${call.contractId}, ${String(a[1])}) on ${String(a[0])}` };
  return { rows, signature: `${call.fn}(${a.map(String).join(", ")})` };
}
