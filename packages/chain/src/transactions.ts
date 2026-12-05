import { MirrorError, mirrorGet, txIdForMirror, txIdFromMirror } from "./mirror.js";

/** One transaction as the mirror node lists it. */
export interface MirrorTxRecord {
  transaction_id: string;
  result: string;
  name?: string;
  memo_base64?: string;
  nonce?: number;
  scheduled?: boolean;
}

/** How a transaction ended, with its ID in SDK form ("0.0.1@1700000000.000000001"). */
export interface TxResult {
  txId: string;
  status: string;
}

/** The top-level (not scheduled, not child) transaction with this mirror ID. Pure. */
export function topLevelTx(txs: MirrorTxRecord[], mirrorId: string): MirrorTxRecord | undefined {
  return txs.find((t) => t.transaction_id === mirrorId && !t.scheduled && (t.nonce ?? 0) === 0);
}

/** The payer's own top-level transaction whose memo is exactly `memo`. Pure. */
export function txWithMemo(txs: MirrorTxRecord[], payerId: string, memo: string): MirrorTxRecord | undefined {
  const want = btoa(memo);
  return txs.find((t) => t.memo_base64 === want && t.transaction_id.startsWith(`${payerId}-`) && !t.scheduled && (t.nonce ?? 0) === 0);
}

/** How `txId` ended, read from the mirror node; null when the mirror node has no record of it. */
export async function getTransactionResult(txId: string): Promise<TxResult | null> {
  const id = txIdForMirror(txId);
  try {
    const tx = topLevelTx((await mirrorGet<{ transactions: MirrorTxRecord[] }>(`/api/v1/transactions/${id}`)).transactions, id);
    return tx ? { txId, status: tx.result } : null;
  } catch (err) {
    if (err instanceof MirrorError && err.status === 404) return null;
    throw err;
  }
}

const seconds = (d: Date) => (d.getTime() / 1000).toFixed(3);

/** The payer's transaction with this exact memo that reached consensus between `from` and `to`; null when there is none. */
export async function findTransactionByMemo(payerId: string, memo: string, from: Date, to: Date): Promise<TxResult | null> {
  let path: string | null =
    `/api/v1/transactions?account.id=${payerId}&timestamp=gte:${seconds(from)}&timestamp=lte:${seconds(to)}&order=asc&limit=100`;
  for (let page = 0; path && page < 10; page++) {
    const body: { transactions: MirrorTxRecord[]; links?: { next?: string | null } } = await mirrorGet(path);
    const hit = txWithMemo(body.transactions, payerId, memo);
    if (hit) return { txId: txIdFromMirror(hit.transaction_id), status: hit.result };
    path = body.links?.next ?? null;
  }
  return null;
}
