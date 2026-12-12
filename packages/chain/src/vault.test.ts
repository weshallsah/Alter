import { getContractAddress } from "viem";
import { describe, expect, it } from "vitest";
import { walletAbi } from "./abi.js";
import type { ChainClient } from "./env.js";
import { buildVaultDeployTx, findOwnerVault, VAULT_BYTECODE, verifyVaultDeployment, VaultVerifyError } from "./vault.js";

const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const OWNER = a(0x10), AGENT = a(0xaa), ROUTER = a(1), WETH = a(2), VAULT = a(0x900);
const HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
const expectation = { vaultAddress: VAULT, txHash: HASH, owner: OWNER, agent: AGENT, router: ROUTER, weth: WETH };

interface Over { chainId?: number; receipt?: unknown; input?: string; code?: string; reads?: Record<string, string> }
function fakeClient(o: Over = {}): ChainClient {
  const reads: Record<string, string> = { owner: OWNER, agent: AGENT, router: ROUTER, weth: WETH, ...o.reads };
  return {
    getChainId: async () => o.chainId ?? 84532,
    getTransactionReceipt: async () => {
      if (o.receipt === null) throw Object.assign(new Error("Transaction receipt could not be found"), { name: "TransactionReceiptNotFoundError" });
      return o.receipt ?? { status: "success", contractAddress: VAULT, blockNumber: 7n };
    },
    getTransaction: async () => ({ input: o.input ?? `${VAULT_BYTECODE}00` }),
    getCode: async () => o.code ?? "0x6080",
    readContract: async ({ functionName }: { functionName: string }) => reads[functionName],
  } as unknown as ChainClient;
}
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof VaultVerifyError ? e.code : `other:${String(e)}`));

describe("buildVaultDeployTx", () => {
  it("is the vault bytecode followed by the encoded constructor arguments", () => {
    const { data } = buildVaultDeployTx({ owner: OWNER, agent: AGENT, router: ROUTER, weth: WETH, perTradeLimit: 5n, dailyCap: 9n });
    expect(data.startsWith(VAULT_BYTECODE)).toBe(true);
    const args = data.slice(VAULT_BYTECODE.length);
    expect(args).toBe([OWNER, AGENT, ROUTER, WETH].map((x) => x.slice(2).padStart(64, "0")).join("") + (5n).toString(16).padStart(64, "0") + (9n).toString(16).padStart(64, "0"));
    expect(walletAbi.find((i) => i.type === "constructor")?.inputs).toHaveLength(6);
  });
});

describe("verifyVaultDeployment", () => {
  it("accepts a vault made for the owner with Alter's agent, router and weth", async () => {
    const out = await verifyVaultDeployment({ ...expectation, owner: OWNER.toUpperCase().replace("0X", "0x") as `0x${string}` }, fakeClient());
    expect(out).toEqual({ address: VAULT, txHash: HASH, blockNumber: 7n });
  });
  it("refuses another chain, before reading anything else", async () => {
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ chainId: 1 })))).toBe("wrong_chain");
  });
  it("refuses a missing, reverted or non-creating transaction", async () => {
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ receipt: null })))).toBe("tx_not_found");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ receipt: { status: "reverted", contractAddress: VAULT } })))).toBe("tx_reverted");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ receipt: { status: "success", contractAddress: null } })))).toBe("not_a_deploy");
  });
  it("refuses a contract address that differs from the receipt's", async () => {
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ receipt: { status: "success", contractAddress: a(0x901) } })))).toBe("wrong_address");
  });
  it("refuses other code, or no code", async () => {
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ input: "0x6080" })))).toBe("wrong_bytecode");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ code: "0x" })))).toBe("no_code");
  });
  it("refuses the wrong owner, agent, router or weth", async () => {
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ reads: { owner: a(0x11) } })))).toBe("wrong_owner");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ reads: { agent: a(0xbb) } })))).toBe("wrong_agent");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ reads: { router: a(3) } })))).toBe("wrong_router");
    expect(await code(verifyVaultDeployment(expectation, fakeClient({ reads: { weth: a(4) } })))).toBe("wrong_weth");
  });
  it("lets a node error through", async () => {
    const c = { ...fakeClient(), getChainId: async () => { throw new Error("rpc down"); } } as unknown as ChainClient;
    expect(await code(verifyVaultDeployment(expectation, c))).toMatch(/^other:/);
  });
});

describe("findOwnerVault", () => {
  const exp = { owner: OWNER, agent: AGENT, router: ROUTER, weth: WETH };
  const vaultAt = (nonce: number) => getContractAddress({ from: OWNER, nonce: BigInt(nonce) });
  /** The owner has sent 5 transactions; nonce 2 deployed the vault, so only that address has code. */
  function chainWithVaultAtNonce2(reads: Record<string, string> = {}): ChainClient {
    const base = fakeClient({ reads, receipt: { status: "success", contractAddress: vaultAt(2), blockNumber: 7n } }) as unknown as Record<string, unknown>;
    return {
      ...base,
      getTransactionCount: async () => 5,
      getCode: async ({ address, blockNumber }: { address: string; blockNumber?: bigint }) =>
        address.toLowerCase() === vaultAt(2).toLowerCase() && (blockNumber === undefined || blockNumber >= 7n) ? "0x6080" : "0x",
      getBlockNumber: async () => 100n,
      getBlock: async () => ({ transactions: [{ from: OWNER, nonce: 2, to: null, hash: HASH }] }),
    } as unknown as ChainClient;
  }

  it("finds the vault the owner deployed from its address and nonce alone", async () => {
    const v = await findOwnerVault(exp, chainWithVaultAtNonce2());
    expect(v).toEqual({ address: vaultAt(2).toLowerCase(), txHash: HASH, blockNumber: 7n });
  });

  it("skips a contract that is not an Alter vault for this owner", async () => {
    expect(await findOwnerVault(exp, chainWithVaultAtNonce2({ owner: a(0x99) }))).toBeNull();
  });

  it("is null for an owner with no transactions", async () => {
    const c = { ...(chainWithVaultAtNonce2() as unknown as object), getTransactionCount: async () => 0 } as unknown as ChainClient;
    expect(await findOwnerVault(exp, c)).toBeNull();
  });
});
