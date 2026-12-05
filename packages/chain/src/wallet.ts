import {
  Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  PrivateKey,
  ReceiptStatusError,
} from "@hashgraph/sdk";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  defineChain,
  encodeDeployData,
  encodeFunctionData,
  hexToBytes,
  http,
  type Abi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { walletAbi } from "./abi.js";
import { assertTestnet, requireEnv } from "./env.js";
import { getAccount, getContractResult, MirrorError, readContract, type Address } from "./mirror.js";

/** DER-encoded (starts with 30) or raw ECDSA hex, with or without 0x. */
export function parseKey(text: string): PrivateKey {
  const hex = text.trim().replace(/^0x/, "");
  return hex.startsWith("30") ? PrivateKey.fromStringDer(hex) : PrivateKey.fromStringECDSA(hex);
}

/** A testnet client that signs and pays as one account. */
export function makeClient(accountId: string, key: string): Client {
  assertTestnet();
  const client = Client.forTestnet();
  client.setOperator(accountId, parseKey(key));
  // Testnet fees for file and contract transactions can exceed the SDK defaults. (The SDK rejects values above ~21 HBAR.)
  client.setDefaultMaxTransactionFee(new Hbar(20));
  return client;
}

export interface TxOutcome {
  ok: boolean;
  txId: string;
  /** Hedera receipt status, e.g. SUCCESS or CONTRACT_REVERT_EXECUTED. */
  status: string;
  /** Decoded revert reason when the contract reverted, e.g. "OverPerTradeLimit(300000000, 200000000)". */
  revert?: string;
  /** Why the receipt could not be read, when the status is TX_STATUS_UNKNOWN. */
  error?: string;
}

/** The transaction was submitted but its receipt never came (e.g. a timeout): it may still have run. */
export const TX_STATUS_UNKNOWN = "UNKNOWN";

export interface CallOptions {
  gas?: number;
  payableTinybar?: bigint;
  /** Transaction memo, public on the network. */
  memo?: string;
}

/** Send a state-changing call and wait for its receipt. A revert or a lost receipt is returned with the txId, not thrown. */
export async function sendContractTx(
  client: Client,
  contract: Address,
  abi: Abi,
  functionName: string,
  args: unknown[],
  opts: CallOptions = {},
): Promise<TxOutcome> {
  const data = encodeFunctionData({ abi, functionName, args });
  const tx = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, contract))
    .setGas(opts.gas ?? 400_000)
    .setFunctionParameters(hexToBytes(data));
  if (opts.payableTinybar) tx.setPayableAmount(Hbar.fromTinybars(opts.payableTinybar.toString()));
  if (opts.memo) tx.setTransactionMemo(opts.memo);
  const response = await tx.execute(client);
  const txId = response.transactionId.toString();
  try {
    const receipt = await response.getReceipt(client);
    return { ok: true, txId, status: receipt.status.toString() };
  } catch (err) {
    if (!(err instanceof ReceiptStatusError)) {
      return { ok: false, txId, status: TX_STATUS_UNKNOWN, error: err instanceof Error ? err.message : String(err) };
    }
    return { ok: false, txId, status: err.status.toString(), revert: await revertReason(txId, abi) };
  }
}

/** Read the revert data from the mirror node and decode it against the ABI's custom errors. */
export async function revertReason(txId: string, abi: Abi): Promise<string | undefined> {
  const result = await getContractResult(txId).catch(() => null);
  const raw = result?.error_message;
  if (!raw) return undefined;
  if (!raw.startsWith("0x")) return raw;
  try {
    const decoded = decodeErrorResult({ abi, data: raw as Hex });
    return `${decoded.errorName}(${(decoded.args ?? []).map(String).join(", ")})`;
  } catch {
    return raw;
  }
}

export const sendWalletTx = (
  client: Client,
  wallet: Address,
  functionName: string,
  args: unknown[],
  opts?: CallOptions,
) => sendContractTx(client, wallet, walletAbi as Abi, functionName, args, opts);

export interface DeployArgs {
  bytecode: Hex;
  owner: Address;
  agent: Address;
  router: Address;
  whbar: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

/** Measured AlterVault deploy is about 1.11M gas; used when the relay cannot estimate. */
const DEPLOY_GAS_FALLBACK = 1_500_000n;

/**
 * Deploy through the JSON-RPC relay (the bytecode is too large for one native
 * transaction, and the relay handles that). `key` is the deployer's ECDSA key.
 */
export async function deployWallet(key: string, a: DeployArgs): Promise<{ contractId: string; address: Address; txHash: Hex }> {
  assertTestnet();
  const chain = defineChain({
    id: 296,
    name: "Hedera Testnet",
    nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
    rpcUrls: { default: { http: [requireEnv("HEDERA_RPC_URL")] } },
  });
  const account = privateKeyToAccount(`0x${parseKey(key).toStringRaw()}`);
  const transport = http();
  const publicClient = createPublicClient({ chain, transport });
  const walletClient = createWalletClient({ account, chain, transport });
  const args = [a.owner, a.agent, a.router, a.whbar, a.perTradeLimit, a.dailyCap] as const;
  // Hedera charges at least 80% of the gas limit, so the limit tracks the estimate instead of a fixed 3M.
  const estimate = await publicClient
    .estimateGas({ account, data: encodeDeployData({ abi: walletAbi, bytecode: a.bytecode, args }) })
    .catch(() => DEPLOY_GAS_FALLBACK);
  const gas = estimate < DEPLOY_GAS_FALLBACK ? (estimate * 6n) / 5n : DEPLOY_GAS_FALLBACK;
  const txHash = await walletClient.deployContract({
    abi: walletAbi,
    bytecode: a.bytecode,
    args,
    gas,
    gasPrice: await publicClient.getGasPrice(),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploy transaction ${txHash} failed`);
  const address = receipt.contractAddress.toLowerCase() as Address;
  // The mirror node shows the new contract a few seconds after consensus.
  for (let i = 0; i < 10; i++) {
    try {
      return { contractId: (await getAccount(address)).account, address, txHash };
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`deployed ${address} but the mirror node does not show it yet`);
}

export interface WalletState {
  address: Address;
  contractId: string;
  owner: Address;
  agent: Address;
  paused: boolean;
  perTradeLimit: bigint;
  dailyCap: bigint;
  spentToday: bigint;
  /** HBAR balance in tinybars. */
  balance: bigint;
  tokens: { tokenId: string; balance: bigint }[];
}

export async function readWallet(wallet: Address): Promise<WalletState> {
  const read = (fn: string) => readContract(wallet, walletAbi as Abi, fn);
  const [owner, agent, paused, perTradeLimit, dailyCap, spentToday, account] = await Promise.all([
    read("owner"),
    read("agent"),
    read("paused"),
    read("perTradeLimit"),
    read("dailyCap"),
    read("spentToday"),
    getAccount(wallet),
  ]);
  return {
    address: wallet,
    contractId: account.account,
    owner: owner as Address,
    agent: agent as Address,
    paused: paused as boolean,
    perTradeLimit: perTradeLimit as bigint,
    dailyCap: dailyCap as bigint,
    spentToday: spentToday as bigint,
    balance: BigInt(account.balance.balance),
    tokens: (account.balance.tokens ?? []).map((t) => ({ tokenId: t.token_id, balance: BigInt(t.balance) })),
  };
}

export const isTokenAllowed = async (wallet: Address, token: Address) =>
  (await readContract(wallet, walletAbi as Abi, "allowedToken", [token])) as boolean;

/**
 * The vault contract's version: 2 can sell, 1 only buys. Version 1 vaults have no version() function, so the
 * call reverts, which the mirror node answers with HTTP 400. Any other failure is thrown, never taken as 1.
 */
export async function vaultVersion(wallet: Address): Promise<number> {
  try {
    return Number((await readContract(wallet, walletAbi as Abi, "version")) as bigint);
  } catch (err) {
    if (err instanceof MirrorError && err.status === 400) return 1;
    throw err;
  }
}

/** First vault contract version with sell() and ownerSell(). */
export const SELLING_VAULT_VERSION = 2;
