import type { ReviewCall } from "@/lib/describe-call";
import { hbarText } from "@/lib/vault-calls";

const TINYBAR = 1e8;
const hbarOf = (tinybar: unknown) => Number(BigInt(String(tinybar))) / TINYBAR;

/** Hedera's fee schedule prices a ScheduleSign at $0.001. */
export const SCHEDULE_SIGN_USD = 0.001;

export interface TxSummary {
  /** HBAR that leaves your account or vault. */
  spend: { hbar: number; from: string } | null;
  /** What you get; `atLeast` for a swap's minimum. */
  get: { text: string; hbar?: number; atLeast?: boolean } | null;
  /** Calls that move no money, in plain words. */
  changes: string[];
  /** Total gas limit of the contract calls; the fee is gas times the network's gas price. */
  gas: number;
}

/** The plain summary a review shows above the exact calls. */
export function summarize(calls: ReviewCall[], notes: { token?: string; minOut?: string } = {}): TxSummary {
  let spend: TxSummary["spend"] = null;
  let get: TxSummary["get"] = null;
  const changes: string[] = [];
  let gas = 0;
  const addSpend = (hbar: number, from: string) => (spend = { hbar: (spend?.hbar ?? 0) + hbar, from });
  for (const c of calls) {
    gas += c.gas;
    switch (c.fn) {
      case "deposit": {
        const hbar = Number(c.payableHbar ?? 0);
        addSpend(hbar, "From your account");
        const total: number = (get?.hbar ?? 0) + hbar;
        get = { text: `${hbarText(total)} HBAR in your vault`, hbar: total };
        break;
      }
      case "withdraw": {
        const hbar: number = (get?.hbar ?? 0) + hbarOf(c.args[0]);
        get = { text: `${hbarText(hbar)} HBAR in your account`, hbar };
        break;
      }
      case "ownerSwap":
        addSpend(hbarOf(c.args[1]), "From your vault");
        get = { text: notes.minOut ?? `${String(c.args[2])} of the smallest unit`, atLeast: true };
        break;
      default:
        changes.push(c.label);
    }
  }
  return { spend, get, changes, gas };
}

/** The network fee in HBAR: gas limit times tinybar per gas. Hedera bills at least 80% of the limit, at most all of it. */
export function feeHbar(gas: number, tinybarPerGas: number): number {
  return (gas * tinybarPerGas) / TINYBAR;
}
