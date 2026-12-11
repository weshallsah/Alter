import { CALL_GAS_CAPS, isSignInMessageFor, type CallFn } from "@alter/core";
import { walletAbi } from "@alter/chain/abi";
import { createPublicClient, createWalletClient, decodeFunctionData, http, parseAbi, toFunctionSelector, type AbiFunction, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { apiBaseUrl } from "../api";
import { revertDataOf } from "./revert";

export interface DevSignerEnv {
  NODE_ENV?: string;
  NEXT_PUBLIC_DEV_SIGNER?: string;
  /** The dev account's private key (the same key as OWNER_KEY); a viem local account signs with it. */
  DEV_SIGNER_KEY?: string;
  /** Optional: the address DEV_SIGNER_KEY must belong to, as a check against a wrong key. */
  DEV_SIGNER_ADDRESS?: string;
  /** Comma-separated vault addresses the dev signer may call. Unset: only the dev account's own vault, read from the api's /me. */
  DEV_SIGNER_CONTRACTS?: string;
}

/** What the dev signer sends: one call from the dev account. */
export interface DevTx {
  from: `0x${string}`;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  gas: bigint;
}

/** Sends a signed transaction and waits for its receipt. Swapped out in tests. */
export type Executor = (tx: DevTx, key: Hex) => Promise<{ transactionId: string; status: "success" | "reverted"; revert?: string | null }>;

/** The vault address of `account`'s own vault as the api knows it for this browser's session, or null. Swapped out in tests. */
export type OwnVault = (req: Request, account: string) => Promise<string | null>;

const apiOwnVault: OwnVault = async (req, account) => {
  try {
    const headers: Record<string, string> = { cookie: req.headers.get("cookie") ?? "" };
    if (process.env.PROXY_SECRET) headers["x-alter-proxy"] = process.env.PROXY_SECRET;
    const res = await fetch(`${apiBaseUrl()}/me`, { headers, cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const me = (await res.json()) as { accountId?: string; vault?: { contractId?: string } | null };
    return me.accountId?.toLowerCase() === account ? (me.vault?.contractId?.toLowerCase() ?? null) : null;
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
const erc20Transfer = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
const TRANSFER_SELECTOR = toFunctionSelector(erc20Transfer[0]);
const selectorOf = (data: string) => (/^0x[0-9a-fA-F]{8}/.test(data) ? data.slice(0, 10).toLowerCase() : null);

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const hostnameOf = (host: string) => host.replace(/:\d+$/, "").toLowerCase();

export const devSignerAllowed = (env: DevSignerEnv) => env.NODE_ENV === "development" && env.NEXT_PUBLIC_DEV_SIGNER === "1";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const notFound = () => new Response("Not found", { status: 404 });

/** Why the dev signer will not send this transaction, or null when it may. */
async function refuseTx(tx: DevTx, req: Request, account: string, env: DevSignerEnv, ownVault: OwnVault): Promise<string | null> {
  // Read from process.env when the caller's env object does not name it (the route passes a fixed list).
  const listedRaw = "DEV_SIGNER_CONTRACTS" in env ? env.DEV_SIGNER_CONTRACTS : process.env.DEV_SIGNER_CONTRACTS;
  const listed = (listedRaw ?? "").split(",").map((c) => c.trim().toLowerCase()).filter(Boolean);
  const own = listed.length > 0 ? null : await ownVault(req, account);
  const vaultOk = (address: string) => (listed.length > 0 ? listed.includes(address.toLowerCase()) : own === address.toLowerCase());
  const notOwn = (address: string) =>
    listed.length > 0
      ? `The dev signer only calls the contracts in DEV_SIGNER_CONTRACTS, not ${address}.`
      : `The dev signer only calls ${account}'s own vault, and ${address} is not it. Set DEV_SIGNER_CONTRACTS to allow others.`;

  const selector = selectorOf(tx.data);
  // A token deposit: an ERC-20 transfer of any token into an allowed vault.
  if (selector === TRANSFER_SELECTOR) {
    let to: string;
    try {
      to = decodeFunctionData({ abi: erc20Transfer, data: tx.data }).args[0] as string;
    } catch {
      return "The dev signer could not read that token transfer.";
    }
    if (!vaultOk(to)) return notOwn(to);
    if (tx.value !== 0n) return "A token transfer sends no ETH.";
    if (tx.gas > BigInt(CALL_GAS_CAPS.depositToken)) return `The gas limit ${tx.gas} is above the ${CALL_GAS_CAPS.depositToken} a token deposit ever needs.`;
    return null;
  }
  if (!vaultOk(tx.to)) return notOwn(tx.to);
  const fn = OWNER_FNS.get(selector ?? "");
  if (!fn) return "The dev signer only signs the vault's owner calls.";
  if (tx.value !== 0n && fn !== "deposit") return `A ${fn} call sends no ETH.`;
  if (tx.gas > BigInt(CALL_GAS_CAPS[fn])) return `The gas limit ${tx.gas} is above the ${CALL_GAS_CAPS[fn]} a ${fn} call ever needs.`;
  return null;
}

const rpcUrl = () => process.env.BASE_RPC_URL || baseSepolia.rpcUrls.default.http[0];

const baseSepoliaExecutor: Executor = async (tx, key) => {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: baseSepolia, transport: http(rpcUrl()) });
  const client = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl()) });
  const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value, gas: tx.gas });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status === "success") return { transactionId: hash, status: "success" };
  // A reverted transaction: replay it at its block to read why.
  let revert: string | null = null;
  try {
    await client.call({ account: tx.from, to: tx.to, data: tx.data, value: tx.value, blockNumber: receipt.blockNumber - 1n });
  } catch (err) {
    revert = revertDataOf(err);
  }
  return { transactionId: hash, status: "reverted", revert };
};

function parseKey(text: string): Hex | null {
  const hex = text.startsWith("0x") ? text : `0x${text}`;
  return /^0x[0-9a-fA-F]{64}$/.test(hex) ? (hex as Hex) : null;
}

/**
 * The dev signer (contract decision 8): speaks personal_sign and eth_sendTransaction like a wallet, with a
 * Base Sepolia key that never leaves this server. 404 unless NODE_ENV is development.
 */
export async function handleDevSigner(
  req: Request,
  env: DevSignerEnv,
  execute: Executor = baseSepoliaExecutor,
  ownVault: OwnVault = apiOwnVault,
): Promise<Response> {
  if (!devSignerAllowed(env)) return notFound();
  // A page on another name (DNS rebinding) reaching this server carries its own Host.
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  if (!LOCAL_HOSTS.has(hostnameOf(host))) return json({ error: "The dev signer only answers on localhost or 127.0.0.1." }, 403);

  const keyText = env.DEV_SIGNER_KEY?.trim();
  if (!keyText) return json({ error: "The dev signer needs DEV_SIGNER_KEY (the owner's Base Sepolia key) in apps/web/.env.local." }, 503);
  const key = parseKey(keyText);
  if (!key) return json({ error: "DEV_SIGNER_KEY is not a valid private key (64 hex digits)." }, 503);
  const local = privateKeyToAccount(key);
  const account = local.address.toLowerCase() as `0x${string}`;
  const expected = env.DEV_SIGNER_ADDRESS?.trim().toLowerCase();
  if (expected && expected !== account) return json({ error: "DEV_SIGNER_KEY does not belong to DEV_SIGNER_ADDRESS." }, 503);

  if (req.method === "GET") return json({ accountId: account });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const site = req.headers.get("sec-fetch-site");
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json") || (site !== null && site !== "same-origin")) {
    return json({ error: "The dev signer only answers this app." }, 403);
  }

  const body = (await req.json().catch(() => null)) as { method?: string; params?: Record<string, unknown> } | null;
  const params = body?.params ?? {};
  if (typeof params.account !== "string" || params.account.toLowerCase() !== account) {
    return json({ error: `The dev signer signs only as ${account} on Base Sepolia.` }, 400);
  }

  if (body?.method === "personal_sign") {
    const message = params.message;
    if (typeof message !== "string") return json({ error: "message must be a string" }, 400);
    // Only Alter's sign-in text for this account; one naming a site must name this page and still be valid.
    const nonce = /^nonce: (.+)$/m.exec(message)?.[1] ?? "";
    const here = { host, origin: `${url.protocol}//${host}` };
    const ok = message.split("\n").length === 3 ? isSignInMessageFor(message, account, nonce) : isSignInMessageFor(message, account, nonce, here);
    if (!ok) return json({ error: "The dev signer only signs Alter's sign-in message for this page." }, 400);
    return json({ signature: await local.signMessage({ message }) });
  }

  if (body?.method === "eth_sendTransaction") {
    const { to, data, value, gas } = params as Record<string, unknown>;
    if (typeof to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(to)) return json({ error: "to must be an address" }, 400);
    if (typeof data !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(data)) return json({ error: "data must be hex" }, 400);
    if (typeof value !== "string" || !/^\d+$/.test(value)) return json({ error: "value must be a whole number of wei" }, 400);
    if (typeof gas !== "string" || !/^\d+$/.test(gas)) return json({ error: "gas must be a whole number" }, 400);
    const tx: DevTx = { from: account, to: to.toLowerCase() as `0x${string}`, data: data as `0x${string}`, value: BigInt(value), gas: BigInt(gas) };
    const refused = await refuseTx(tx, req, account, env, ownVault);
    if (refused) return json({ error: refused }, 400);
    try {
      const result = await execute(tx, key);
      if (result.status === "reverted") {
        return json({ error: "The transaction reverted on Base Sepolia.", txId: result.transactionId, revert: result.revert ?? null }, 422);
      }
      return json(result);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message.split("\n")[0] : "The transaction could not be sent." }, 502);
    }
  }

  return json({ error: `Unknown method ${String(body?.method)}` }, 400);
}
