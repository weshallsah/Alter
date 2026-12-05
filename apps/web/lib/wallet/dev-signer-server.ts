import type { Transaction } from "@hashgraph/sdk";

export interface DevSignerEnv {
  NODE_ENV?: string;
  NEXT_PUBLIC_DEV_SIGNER?: string;
  DEV_SIGNER_ACCOUNT_ID?: string;
  DEV_SIGNER_KEY?: string;
}

/** Runs a signed transaction and waits for its receipt. Swapped out in tests. */
export type Executor = (tx: Transaction) => Promise<{ transactionId: string; status: string }>;

export const devSignerAllowed = (env: DevSignerEnv) => env.NODE_ENV === "development" && env.NEXT_PUBLIC_DEV_SIGNER === "1";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const notFound = () => new Response("Not found", { status: 404 });

const testnetExecutor: Executor = async (tx) => {
  const { Client } = await import("@hashgraph/sdk");
  const client = Client.forTestnet();
  try {
    const response = await tx.execute(client);
    const receipt = await response.getReceipt(client);
    return { transactionId: response.transactionId.toString(), status: receipt.status.toString() };
  } finally {
    client.close();
  }
};

/**
 * The dev signer (contract decision 8): speaks hedera_signMessage and hedera_signAndExecuteTransaction
 * like a wallet, with a testnet key that never leaves this server. 404 unless NODE_ENV is development.
 */
export async function handleDevSigner(req: Request, env: DevSignerEnv, execute: Executor = testnetExecutor): Promise<Response> {
  if (!devSignerAllowed(env)) return notFound();

  const accountId = env.DEV_SIGNER_ACCOUNT_ID?.trim();
  const keyText = env.DEV_SIGNER_KEY?.trim();
  if (!accountId || !keyText) {
    return json({ error: "The dev signer needs DEV_SIGNER_ACCOUNT_ID and DEV_SIGNER_KEY in apps/web/.env.local." }, 503);
  }
  if (req.method === "GET") return json({ accountId });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const site = req.headers.get("sec-fetch-site");
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json") || (site !== null && site !== "same-origin")) {
    return json({ error: "The dev signer only answers this app." }, 403);
  }

  const body = (await req.json().catch(() => null)) as { method?: string; params?: Record<string, unknown> } | null;
  const params = body?.params ?? {};
  if (params.signerAccountId !== `hedera:testnet:${accountId}`) {
    return json({ error: `The dev signer signs only as ${accountId} on testnet.` }, 400);
  }

  const { parseKey, signMessageAsWallet } = await import("@alter/chain");
  let key;
  try {
    key = parseKey(keyText);
  } catch {
    return json({ error: "DEV_SIGNER_KEY is not a valid key (DER or ECDSA hex)." }, 503);
  }

  if (body?.method === "hedera_signMessage") {
    if (typeof params.message !== "string") return json({ error: "message must be a string" }, 400);
    return json({ signatureMap: signMessageAsWallet(key, params.message) });
  }

  if (body?.method === "hedera_signAndExecuteTransaction") {
    if (typeof params.transactionList !== "string") return json({ error: "transactionList must be base64" }, 400);
    const { ContractExecuteTransaction, ReceiptStatusError, ScheduleSignTransaction, Transaction } = await import("@hashgraph/sdk");
    let tx: Transaction;
    try {
      tx = Transaction.fromBytes(Buffer.from(params.transactionList, "base64"));
    } catch {
      return json({ error: "The transaction bytes could not be read." }, 400);
    }
    if (!(tx instanceof ContractExecuteTransaction) && !(tx instanceof ScheduleSignTransaction)) {
      return json({ error: "The dev signer only signs vault calls and schedule signatures." }, 400);
    }
    if (tx.transactionId?.accountId?.toString() !== accountId) {
      return json({ error: `The transaction is not paid by ${accountId}.` }, 400);
    }
    try {
      await tx.sign(key);
      return json(await execute(tx));
    } catch (err) {
      if (err instanceof ReceiptStatusError) return json({ error: `The transaction failed on Hedera: ${err.status.toString()}.`, status: err.status.toString() }, 422);
      return json({ error: err instanceof Error ? err.message : "The transaction could not be sent." }, 502);
    }
  }

  return json({ error: `Unknown method ${String(body?.method)}` }, 400);
}
