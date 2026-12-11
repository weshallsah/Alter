import { publicClient, type ChainClient } from "./env.js";

/** How a transaction ended. `txId` is its hash. */
export interface TxResult {
  txId: string;
  status: "success" | "reverted";
}

/** How `hash` ended, from its receipt; null when the node has no receipt for it (not mined yet, or unknown). */
export async function getTransactionResult(hash: string, client: ChainClient = publicClient()): Promise<TxResult | null> {
  try {
    const receipt = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
    return { txId: hash, status: receipt.status };
  } catch (err) {
    if (err instanceof Error && err.name === "TransactionReceiptNotFoundError") return null;
    throw err;
  }
}
