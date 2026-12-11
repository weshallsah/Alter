import { formatEther } from "viem";
import type { ReviewCall } from "@/lib/describe-call";
import { ethText } from "@/lib/vault-calls";

const ethOf = (wei: unknown) => Number(formatEther(BigInt(String(wei))));

export interface TxSummary {
  /** ETH that leaves your account or vault. */
  spend: { eth: number; from: string } | null;
  /** Tokens that leave your vault in a sale, in plain words. */
  sell: { text: string } | null;
  /** What you get; `atLeast` for a swap's minimum. */
  get: { text: string; eth?: number; atLeast?: boolean } | null;
  /** Calls that move no money, in plain words. */
  changes: string[];
  /** Total gas limit of the contract calls; the fee is gas times the network's gas price. */
  gas: number;
}

/** The plain summary a review shows above the exact calls. */
export function summarize(calls: ReviewCall[], notes: { token?: string; minOut?: string; sold?: string } = {}): TxSummary {
  let spend: TxSummary["spend"] = null;
  let sell: TxSummary["sell"] = null;
  let get: TxSummary["get"] = null;
  const changes: string[] = [];
  let gas = 0;
  const addSpend = (eth: number, from: string) => (spend = { eth: (spend?.eth ?? 0) + eth, from });
  // Calls on more than one vault move funds between them (an upgrade): what leaves one vault arrives in the other,
  // so adding it up as spent and received would double it. Each step is listed in its own words instead.
  if (new Set(calls.map((c) => c.contractId)).size > 1) {
    for (const c of calls) gas += c.gas;
    return { spend, sell: null, get, changes: calls.map((c) => c.label), gas };
  }
  for (const c of calls) {
    gas += c.gas;
    switch (c.fn) {
      case "deposit": {
        const eth = Number(c.payableEth ?? 0);
        addSpend(eth, "From your account");
        const total: number = (get?.eth ?? 0) + eth;
        get = { text: `${ethText(total)} ETH in your vault`, eth: total };
        break;
      }
      case "withdraw": {
        const eth: number = (get?.eth ?? 0) + ethOf(c.args[0]);
        get = { text: `${ethText(eth)} ETH in your account`, eth };
        break;
      }
      case "ownerSwap":
        addSpend(ethOf(c.args[1]), "From your vault");
        get = { text: notes.minOut ?? `${String(c.args[2])} of the smallest unit`, atLeast: true };
        break;
      case "ownerSell":
        sell = { text: notes.sold ?? `${String(c.args[1])} of the smallest unit` };
        get = { text: notes.minOut ?? `${ethText(ethOf(c.args[2]))} ETH`, eth: ethOf(c.args[2]), atLeast: true };
        break;
      default:
        changes.push(c.label);
    }
  }
  return { spend, sell, get, changes, gas };
}

/** The most the network fee can be in ETH: gas limit times the gas price in wei. */
export function feeEth(gas: number, weiPerGas: bigint): number {
  return Number(formatEther(BigInt(gas) * weiPerGas));
}
