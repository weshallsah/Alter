import type { Transaction } from "@hiero-ledger/sdk";
import type { WalletBackend } from "./backend";
import { signerAccountId } from "./config";
import { failedTx, fetchRevertData, isRevert } from "./revert";
import { freezeForPayer, toBase64 } from "./transactions";

const CONNECTED = "alter.devSigner.connected";
const PATH = "/api/dev-signer";

async function call<T>(method: string, params: unknown): Promise<T> {
  const res = await fetch(PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `The dev signer failed (HTTP ${res.status}).`);
  return body;
}

async function account(): Promise<string> {
  const res = await fetch(PATH, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { accountId?: string; error?: string } | null;
  if (!res.ok || !body?.accountId) throw new Error(body?.error ?? `The dev signer is not available (HTTP ${res.status}).`);
  return body.accountId;
}

/** Same shape as the WalletConnect backend; the key stays in the Next server's route handler. */
export async function createDevBackend(): Promise<WalletBackend> {
  return {
    async restore() {
      return localStorage.getItem(CONNECTED) ? account() : null;
    },
    async connect() {
      const id = await account();
      localStorage.setItem(CONNECTED, "1");
      return id;
    },
    async disconnect() {
      localStorage.removeItem(CONNECTED);
    },
    async signMessage(accountId: string, message: string) {
      const { signatureMap } = await call<{ signatureMap: string }>("hedera_signMessage", {
        signerAccountId: signerAccountId(accountId),
        message,
      });
      return signatureMap;
    },
    async execute(accountId: string, tx: Transaction) {
      freezeForPayer(tx, accountId);
      try {
        const { transactionId } = await call<{ transactionId: string }>("hedera_signAndExecuteTransaction", {
          signerAccountId: signerAccountId(accountId),
          transactionList: toBase64(tx.toBytes()),
        });
        return transactionId;
      } catch (err) {
        // Only a failed receipt means the transaction reached Hedera and has a page to link.
        if (!(err instanceof Error) || !err.message.includes("failed on Hedera")) throw err;
        const txId = tx.transactionId!.toString();
        throw failedTx(err, txId, isRevert(err) ? await fetchRevertData(txId) : null);
      }
    },
  };
}
