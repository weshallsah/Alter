import type { SendableTx, WalletBackend } from "./backend";
import { failedTx } from "./revert";

const CONNECTED = "alter.devSigner.connected";
const PATH = "/api/dev-signer";

async function call<T>(method: string, params: unknown): Promise<T> {
  const res = await fetch(PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string; txId?: string; revert?: string | null }) | null;
  if (!res.ok || !body) {
    const message = body?.error ?? `The dev signer failed (HTTP ${res.status}).`;
    // A reverted transaction has a hash and revert data; keep both for the error toast.
    if (body?.txId) throw failedTx(new Error(message), body.txId, body.revert ?? null);
    throw new Error(message);
  }
  return body;
}

async function account(): Promise<string> {
  const res = await fetch(PATH, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { accountId?: string; error?: string } | null;
  if (!res.ok || !body?.accountId) throw new Error(body?.error ?? `The dev signer is not available (HTTP ${res.status}).`);
  return body.accountId;
}

/** Same shape as the real-wallet backend; the key stays in the Next server's route handler. */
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
    async signMessage(accountAddress: string, message: string) {
      const { signature } = await call<{ signature: string }>("personal_sign", { account: accountAddress, message });
      return signature;
    },
    async execute(accountAddress: string, tx: SendableTx) {
      const { transactionId } = await call<{ transactionId: string }>("eth_sendTransaction", {
        account: accountAddress,
        to: tx.to,
        data: tx.data,
        value: tx.value.toString(),
        gas: tx.gas.toString(),
      });
      return transactionId;
    },
  };
}
