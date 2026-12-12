import { encodeDeployData, getContractAddress, type Hex } from "viem";
import { walletAbi } from "./abi.js";
import { BASE_SEPOLIA_CHAIN_ID, publicClient, type Address, type ChainClient } from "./env.js";
import { findDeployBlock } from "./logs.js";
import { VAULT_BYTECODE } from "./vault-bytecode.js";

export { VAULT_BYTECODE };

/** The constructor arguments of AlterVault (contracts/contracts/AlterVault.sol). Limits are wei. */
export interface VaultDeployTxInput {
  owner: Address;
  agent: Address;
  router: Address;
  weth: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

/**
 * The deploy transaction for an AlterVault: `{ data }` is VAULT_BYTECODE plus the ABI-encoded constructor arguments.
 * The owner's wallet sends it with no `to` (a contract creation), e.g. `walletClient.sendTransaction({ data, chain })`,
 * then reports `{ vaultAddress, txHash }` to POST /vault/register. Pure; the browser and the scripts share it.
 *
 *   buildVaultDeployTx({ owner, agent, router, weth, perTradeLimit, dailyCap }): { data: Hex }
 */
export function buildVaultDeployTx(input: VaultDeployTxInput): { data: Hex } {
  return {
    data: encodeDeployData({
      abi: walletAbi,
      bytecode: VAULT_BYTECODE,
      args: [input.owner, input.agent, input.router, input.weth, input.perTradeLimit, input.dailyCap],
    }),
  };
}

/** What a vault must be for Alter to accept it. Addresses compare case-insensitively. */
export interface VaultExpectation {
  vaultAddress: Address;
  txHash: Hex;
  owner: Address;
  agent: Address;
  router: Address;
  weth: Address;
}

export type VaultVerifyCode =
  | "wrong_chain"
  | "tx_not_found"
  | "tx_reverted"
  | "not_a_deploy"
  | "wrong_address"
  | "no_code"
  | "wrong_bytecode"
  | "wrong_owner"
  | "wrong_agent"
  | "wrong_router"
  | "wrong_weth";

/** A vault that failed a check; `code` is stable, `message` is for the owner. */
export class VaultVerifyError extends Error {
  constructor(
    readonly code: VaultVerifyCode,
    message: string,
  ) {
    super(message);
    this.name = "VaultVerifyError";
  }
}

export interface VerifiedVault {
  address: Address;
  txHash: Hex;
  blockNumber: bigint;
}

const same = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/**
 * Checks on chain that `txHash` deployed a genuine AlterVault at `vaultAddress` for `owner`: chain id 84532, a
 * successful receipt whose contractAddress is the vault, a transaction whose input starts with VAULT_BYTECODE (so it
 * is this contract), non-empty code at the address, and owner(), agent(), router(), weth() equal to the expectation.
 * Throws VaultVerifyError on the first failure; a node error propagates. Reads only. Shared by the api and scripts.
 */
export async function verifyVaultDeployment(expect: VaultExpectation, client: ChainClient = publicClient()): Promise<VerifiedVault> {
  const chainId = await client.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) throw new VaultVerifyError("wrong_chain", `The node is on chain ${chainId}; Alter only runs on Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}).`);

  const receipt = await client.getTransactionReceipt({ hash: expect.txHash }).catch((err: unknown) => {
    if (err instanceof Error && /not.?found|could not be found/i.test(`${err.name} ${err.message}`)) return null;
    throw err;
  });
  if (!receipt) throw new VaultVerifyError("tx_not_found", "That transaction is not mined on Base Sepolia yet. Wait for it to confirm and try again.");
  if (receipt.status !== "success") throw new VaultVerifyError("tx_reverted", "That deploy transaction reverted, so there is no vault.");
  if (!receipt.contractAddress) throw new VaultVerifyError("not_a_deploy", "That transaction did not create a contract.");
  if (!same(receipt.contractAddress, expect.vaultAddress)) {
    throw new VaultVerifyError("wrong_address", "That transaction created a different contract than the vault address you gave.");
  }

  const tx = await client.getTransaction({ hash: expect.txHash });
  if (!tx.input.toLowerCase().startsWith(VAULT_BYTECODE.toLowerCase())) {
    throw new VaultVerifyError("wrong_bytecode", "That contract was not made from the Alter vault code.");
  }
  const code = await client.getCode({ address: expect.vaultAddress });
  if (!code || code === "0x") throw new VaultVerifyError("no_code", "There is no contract code at that vault address.");

  const read = (functionName: "owner" | "agent" | "router" | "weth") =>
    client.readContract({ address: expect.vaultAddress, abi: walletAbi, functionName }) as Promise<Address>;
  const [owner, agent, router, weth] = await Promise.all([read("owner"), read("agent"), read("router"), read("weth")]);
  if (!same(owner, expect.owner)) throw new VaultVerifyError("wrong_owner", "That vault is owned by a different wallet than the one you are signed in with.");
  if (!same(agent, expect.agent)) throw new VaultVerifyError("wrong_agent", "That vault's agent is not Alter's agent.");
  if (!same(router, expect.router)) throw new VaultVerifyError("wrong_router", "That vault uses a different trade router than Alter's.");
  if (!same(weth, expect.weth)) throw new VaultVerifyError("wrong_weth", "That vault uses a different WETH than Alter's.");

  return { address: expect.vaultAddress.toLowerCase() as Address, txHash: expect.txHash, blockNumber: receipt.blockNumber };
}

/** How many of the owner's latest transactions findOwnerVault looks through for the vault deploy. */
export const OWNER_VAULT_NONCE_SCAN = 200;

/**
 * Find the vault an owner already deployed, from the chain alone (no database): a vault is created straight from the owner's
 * wallet, so its address is fixed by (owner, nonce). Each of the owner's latest nonces is turned into that address, and the first
 * with Alter vault code that passes verifyVaultDeployment (right owner, agent, router and WETH) is the answer, newest first.
 * Returns null when there is none. Reads only.
 */
export async function findOwnerVault(
  expect: Omit<VaultExpectation, "vaultAddress" | "txHash">,
  client: ChainClient = publicClient(),
): Promise<VerifiedVault | null> {
  const count = await client.getTransactionCount({ address: expect.owner });
  for (let nonce = count - 1; nonce >= Math.max(0, count - OWNER_VAULT_NONCE_SCAN); nonce--) {
    const candidate = getContractAddress({ from: expect.owner, nonce: BigInt(nonce) });
    const code = await client.getCode({ address: candidate });
    if (!code || code === "0x") continue;
    const block = await findDeployBlock(candidate, client);
    const { transactions } = await client.getBlock({ blockNumber: block, includeTransactions: true });
    const tx = transactions.find((t) => same(t.from, expect.owner) && t.nonce === nonce && t.to === null);
    if (!tx) continue;
    try {
      return await verifyVaultDeployment({ ...expect, vaultAddress: candidate.toLowerCase() as Address, txHash: tx.hash }, client);
    } catch (err) {
      if (!(err instanceof VaultVerifyError)) throw err;
    }
  }
  return null;
}
