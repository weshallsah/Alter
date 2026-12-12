import {
  createWalletClient,
  decodeErrorResult,
  encodeFunctionData,
  http,
  type Abi,
  type Hex,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { erc20Abi, walletAbi } from "./abi.js";
import { builderDataSuffix } from "./builder-code.js";
import { assertBaseSepolia, chain, publicClient, rpcUrl, type Address, type ChainClient } from "./env.js";
import { getVaultAllowlist, type LogReadOptions } from "./vault-events.js";

/** A 32-byte private key as 0x hex. Accepts it with or without the 0x prefix. */
export function normalizeKey(text: string): Hex {
  const hex = text.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("expected a 32-byte private key in hex");
  return `0x${hex.toLowerCase()}`;
}

/**
 * A wallet client that signs and pays as one account on Base Sepolia (BASE_RPC_URL).
 * When BUILDER_CODE is set (or `builderCode` is given) every transaction it sends carries the ERC-8021 attribution suffix;
 * otherwise calldata is unchanged. deployWallet never carries it.
 */
export function makeWalletClient(privateKey: string, builderCode: string | undefined = process.env.BUILDER_CODE): WalletClient {
  assertBaseSepolia();
  return createWalletClient({
    account: privateKeyToAccount(normalizeKey(privateKey)),
    chain,
    transport: http(rpcUrl()),
    dataSuffix: builderDataSuffix(builderCode),
  });
}

/** The transaction was sent but its receipt never came (e.g. a timeout): it may still have run. */
export const TX_STATUS_UNKNOWN = "UNKNOWN";

export interface TxOutcome {
  ok: boolean;
  /** The transaction hash. Empty when the call reverted while being estimated, before anything was sent. */
  txId: string;
  status: "success" | "reverted" | typeof TX_STATUS_UNKNOWN;
  /** Decoded revert reason when the contract reverted, e.g. "OverPerTradeLimit(300000000000000000, 200000000000000000)". */
  revert?: string;
  /** Why the receipt could not be read, when the status is UNKNOWN. */
  error?: string;
}

export interface SendOptions {
  gas?: bigint;
  /** Wei sent with a payable call. */
  value?: bigint;
  /** Where receipts are read. Default publicClient(). */
  client?: ChainClient;
  /** How long to wait for the receipt. Default 60 s. */
  timeoutMs?: number;
}

/** The revert data an error carries, decoded against the ABI's custom errors (and Error(string)); the raw data when it matches none. Pure. */
export function decodeRevert(err: unknown, abi: Abi = walletAbi as Abi): string | undefined {
  const seen = new Set<unknown>();
  for (let e: unknown = err; e && typeof e === "object" && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    const data = (e as { data?: unknown }).data;
    const hex = typeof data === "string" ? data : typeof (data as { data?: unknown } | undefined)?.data === "string" ? ((data as { data: string }).data) : undefined;
    if (hex && /^0x[0-9a-fA-F]{8,}$/.test(hex)) {
      try {
        const decoded = decodeErrorResult({ abi, data: hex as Hex });
        return `${decoded.errorName}(${(decoded.args ?? []).map(String).join(", ")})`;
      } catch {
        return hex;
      }
    }
  }
  const reason = /reverted with the following reason:\s*([^\n]+)/.exec(String((err as Error | undefined)?.message ?? ""));
  return reason?.[1]?.trim();
}

/** Re-run a mined transaction at its block to read why it reverted; undefined when it does not revert there or the node says nothing. */
export async function revertReason(hash: string, abi: Abi = walletAbi as Abi, client: ChainClient = publicClient()): Promise<string | undefined> {
  try {
    const tx = await client.getTransaction({ hash: hash as Hex });
    if (!tx.to) return undefined;
    await client.call({ account: tx.from, to: tx.to, data: tx.input, value: tx.value, blockNumber: tx.blockNumber });
    return undefined;
  } catch (err) {
    return decodeRevert(err, abi);
  }
}

/**
 * Send a state-changing call to a vault and wait for its receipt. A revert, or a receipt that never comes,
 * is returned (with the hash), not thrown. Any other failure to send (no funds, network down, the wallet said no) is thrown.
 */
export async function sendWalletTx(
  walletClient: WalletClient,
  vault: Address,
  fn: string,
  args: unknown[],
  opts: SendOptions = {},
): Promise<TxOutcome> {
  const client = opts.client ?? publicClient();
  const data = encodeFunctionData({ abi: walletAbi as Abi, functionName: fn, args });
  let hash: Hex;
  try {
    hash = await walletClient.sendTransaction({
      account: walletClient.account!,
      chain,
      to: vault,
      data,
      ...(opts.value !== undefined ? { value: opts.value } : {}),
      ...(opts.gas !== undefined ? { gas: opts.gas } : {}),
    });
  } catch (err) {
    const revert = decodeRevert(err);
    if (revert) return { ok: false, txId: "", status: "reverted", revert };
    throw err;
  }
  try {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: opts.timeoutMs ?? 60_000 });
    if (receipt.status === "success") return { ok: true, txId: hash, status: "success" };
    return { ok: false, txId: hash, status: "reverted", revert: await revertReason(hash, walletAbi as Abi, client) };
  } catch (err) {
    return { ok: false, txId: hash, status: TX_STATUS_UNKNOWN, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface DeployArgs {
  bytecode: Hex;
  owner: Address;
  agent: Address;
  router: Address;
  weth: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

export interface Deployed {
  /** The vault address (same value as `address`; the name is kept to limit churn). */
  contractId: string;
  address: Address;
  txHash: Hex;
  blockNumber: bigint;
}

/** Deploy an AlterVault with the wallet client's account paying. Throws when the deploy reverts. */
export async function deployWallet(walletClient: WalletClient, a: DeployArgs, client: ChainClient = publicClient()): Promise<Deployed> {
  assertBaseSepolia();
  const txHash = await walletClient.deployContract({
    abi: walletAbi,
    bytecode: a.bytecode,
    args: [a.owner, a.agent, a.router, a.weth, a.perTradeLimit, a.dailyCap],
    account: walletClient.account!,
    chain,
    // Trailing bytes would corrupt the constructor arguments: a deploy never carries the Builder Code suffix.
    dataSuffix: "0x",
  });
  const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploy transaction ${txHash} failed`);
  const address = receipt.contractAddress.toLowerCase() as Address;
  return { contractId: address, address, txHash, blockNumber: receipt.blockNumber };
}

export interface WalletState {
  address: Address;
  /** Same value as `address`. */
  contractId: string;
  owner: Address;
  agent: Address;
  paused: boolean;
  perTradeLimit: bigint;
  dailyCap: bigint;
  spentToday: bigint;
  /** ETH balance in wei. */
  balance: bigint;
  /** Every token on the vault's allowlist with the vault's balance of it (which may be 0), from the allowlist events and balanceOf. */
  tokens: { tokenId: string; balance: bigint }[];
}

export interface ReadWalletOptions extends LogReadOptions {
  client?: ChainClient;
}

export async function readWallet(vault: Address, opts: ReadWalletOptions = {}): Promise<WalletState> {
  const client = opts.client ?? publicClient();
  const read = <T>(functionName: string) => client.readContract({ address: vault, abi: walletAbi as Abi, functionName }) as Promise<T>;
  const [owner, agent, paused, perTradeLimit, dailyCap, spentToday, balance, allowed] = await Promise.all([
    read<Address>("owner"),
    read<Address>("agent"),
    read<boolean>("paused"),
    read<bigint>("perTradeLimit"),
    read<bigint>("dailyCap"),
    read<bigint>("spentToday"),
    client.getBalance({ address: vault }),
    getVaultAllowlist(vault, { ...opts, client }),
  ]);
  const tokens = await Promise.all(
    allowed.map(async (token) => ({
      tokenId: token as string,
      balance: await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
    })),
  );
  return { address: vault, contractId: vault, owner, agent, paused, perTradeLimit, dailyCap, spentToday, balance, tokens };
}

export const isTokenAllowed = async (vault: Address, token: Address, client: ChainClient = publicClient()) =>
  (await client.readContract({ address: vault, abi: walletAbi, functionName: "allowedToken", args: [token] })) as boolean;

/** The vault contract's version(): 2 on every vault deployed for Base (it can sell). A contract without version() throws. */
export async function vaultVersion(vault: Address, client: ChainClient = publicClient()): Promise<number> {
  return Number(await client.readContract({ address: vault, abi: walletAbi, functionName: "version" }));
}

/** First vault contract version with sell() and ownerSell(). */
export const SELLING_VAULT_VERSION = 2;
