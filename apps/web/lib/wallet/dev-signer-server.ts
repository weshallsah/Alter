import { CALL_GAS_CAPS, isSignInMessageFor, type CallFn } from "@alter/core";
import { walletAbi } from "@alter/chain/abi";
import type { Transaction } from "@hashgraph/sdk";
import { toFunctionSelector, type AbiFunction } from "viem";
import { apiBaseUrl } from "../api";

export interface DevSignerEnv {
  NODE_ENV?: string;
  NEXT_PUBLIC_DEV_SIGNER?: string;
  DEV_SIGNER_ACCOUNT_ID?: string;
  DEV_SIGNER_KEY?: string;
  /** Comma-separated contract IDs the dev signer may call. Unset: only the dev account's own vault, read from the api's /me. */
  DEV_SIGNER_CONTRACTS?: string;
}

/** Runs a signed transaction and waits for its receipt. Swapped out in tests. */
export type Executor = (tx: Transaction) => Promise<{ transactionId: string; status: string }>;

/** The contract ID of `accountId`'s own vault as the api knows it for this browser's session, or null. Swapped out in tests. */
export type OwnVault = (req: Request, accountId: string) => Promise<string | null>;

const apiOwnVault: OwnVault = async (req, accountId) => {
  try {
    const headers: Record<string, string> = { cookie: req.headers.get("cookie") ?? "" };
    if (process.env.PROXY_SECRET) headers["x-alter-proxy"] = process.env.PROXY_SECRET;
    const res = await fetch(`${apiBaseUrl()}/me`, { headers, cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const me = (await res.json()) as { accountId?: string; vault?: { contractId?: string } | null };
    return me.accountId === accountId ? (me.vault?.contractId ?? null) : null;
  } catch {
    return null;
  }
};

/** The vault's owner calls by their 4-byte selector, so a transaction's function can be named and its gas capped. */
const OWNER_FNS = new Map<string, CallFn>(
  (walletAbi as readonly { type: string; name?: string }[])
    .filter((i): i is AbiFunction => i.type === "function" && (i.name ?? "") in CALL_GAS_CAPS)
    .map((i) => [toFunctionSelector(i), i.name as CallFn]),
);
const selectorOf = (data: Uint8Array | null | undefined) =>
  data && data.length >= 4 ? `0x${[...data.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("")}` : null;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const hostnameOf = (host: string) => host.replace(/:\d+$/, "").toLowerCase();

export const devSignerAllowed = (env: DevSignerEnv) => env.NODE_ENV === "development" && env.NEXT_PUBLIC_DEV_SIGNER === "1";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const notFound = () => new Response("Not found", { status: 404 });

/** Why the dev signer will not sign this vault call, or null when it may. */
async function refuseContractCall(
  tx: { contractId: { toString(): string } | null; gas: { toNumber(): number } | null; functionParameters: Uint8Array | null },
  req: Request,
  accountId: string,
  env: DevSignerEnv,
  ownVault: OwnVault,
): Promise<string | null> {
  const contractId = tx.contractId?.toString() ?? "";
  // Read from process.env when the caller's env object does not name it (the route passes a fixed list).
  const listedRaw = "DEV_SIGNER_CONTRACTS" in env ? env.DEV_SIGNER_CONTRACTS : process.env.DEV_SIGNER_CONTRACTS;
  const listed = (listedRaw ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  if (listed.length > 0) {
    if (!listed.includes(contractId)) return `The dev signer only calls the contracts in DEV_SIGNER_CONTRACTS, not ${contractId}.`;
  } else if ((await ownVault(req, accountId)) !== contractId) {
    return `The dev signer only calls ${accountId}'s own vault, and ${contractId} is not it. Set DEV_SIGNER_CONTRACTS to allow others.`;
  }
  const fn = OWNER_FNS.get(selectorOf(tx.functionParameters) ?? "");
  if (!fn) return "The dev signer only signs the vault's owner calls.";
  const gas = tx.gas?.toNumber() ?? 0;
  if (gas > CALL_GAS_CAPS[fn]) return `The gas limit ${gas} is above the ${CALL_GAS_CAPS[fn]} a ${fn} call ever needs.`;
  return null;
}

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
export async function handleDevSigner(
  req: Request,
  env: DevSignerEnv,
  execute: Executor = testnetExecutor,
  ownVault: OwnVault = apiOwnVault,
): Promise<Response> {
  if (!devSignerAllowed(env)) return notFound();
  // A page on another name (DNS rebinding) reaching this server carries its own Host.
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  if (!LOCAL_HOSTS.has(hostnameOf(host))) return json({ error: "The dev signer only answers on localhost or 127.0.0.1." }, 403);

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
    const message = params.message;
    if (typeof message !== "string") return json({ error: "message must be a string" }, 400);
    // Only Alter's sign-in text for this account; one naming a site must name this page and still be valid.
    const nonce = /^nonce: (.+)$/m.exec(message)?.[1] ?? "";
    const site = { host, origin: `${url.protocol}//${host}` };
    const ok = message.split("\n").length === 3 ? isSignInMessageFor(message, accountId, nonce) : isSignInMessageFor(message, accountId, nonce, site);
    if (!ok) return json({ error: "The dev signer only signs Alter's sign-in message for this page." }, 400);
    return json({ signatureMap: signMessageAsWallet(key, message) });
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
    if (tx instanceof ContractExecuteTransaction) {
      const refused = await refuseContractCall(tx, req, accountId, env, ownVault);
      if (refused) return json({ error: refused }, 400);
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
