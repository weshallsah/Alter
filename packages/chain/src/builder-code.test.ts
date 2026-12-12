import { createWalletClient, custom, encodeFunctionData, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { describe, expect, it } from "vitest";
import { walletAbi } from "./abi.js";
import { builderDataSuffix, readBuilderCode } from "./builder-code.js";
import { AGENT, VAULT } from "./__testing__/fake-client.js";
import { deployWallet, makeWalletClient, sendWalletTx } from "./wallet.js";

const MARKER = "80218021802180218021802180218021";
const DOCUMENTED = "0x62635f62376b33703964610b0080218021802180218021802180218021";
const HASH = `0x${"11".repeat(32)}` as Hex;

/** A wallet client whose provider records the eth_sendTransaction params and answers with a fixed hash. No network. */
function recordingClient(code?: string) {
  const sent: { data?: Hex; to?: string }[] = [];
  const transport = custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === "eth_sendTransaction") {
        sent.push((params as [{ data?: Hex; to?: string }])[0]);
        return HASH;
      }
      if (method === "eth_chainId") return "0x14a34";
      throw new Error(`unexpected ${method}`);
    },
  });
  const wallet = createWalletClient({ account: AGENT as Hex, chain: baseSepolia, transport, dataSuffix: builderDataSuffix(code) });
  return { wallet, sent };
}
const okReceipt = { waitForTransactionReceipt: async () => ({ status: "success", contractAddress: "0x00000000000000000000000000000000000000AB", blockNumber: 1n }) } as never;

describe("builderDataSuffix", () => {
  it("matches the documented example for bc_b7k3p9da", () => {
    expect(builderDataSuffix("bc_b7k3p9da")).toBe(DOCUMENTED);
  });
  it("is undefined for an absent or invalid code", () => {
    for (const bad of [undefined, null, "", "  ", "ab", "has space", "bc,two", "x".repeat(65), "bc_é"]) expect(builderDataSuffix(bad as string | undefined)).toBeUndefined();
  });
});

describe("readBuilderCode", () => {
  it("reads the code back from calldata with the suffix", () => {
    const data = `${encodeFunctionData({ abi: walletAbi, functionName: "deposit" })}${DOCUMENTED.slice(2)}` as Hex;
    expect(readBuilderCode(data)).toBe("bc_b7k3p9da");
    expect(readBuilderCode(data.toUpperCase().replace("0X", "0x"))).toBe("bc_b7k3p9da");
  });
  it("is undefined without a suffix or for malformed input", () => {
    expect(readBuilderCode(encodeFunctionData({ abi: walletAbi, functionName: "deposit" }))).toBeUndefined();
    expect(readBuilderCode("0x")).toBeUndefined();
    expect(readBuilderCode("not hex")).toBeUndefined();
    expect(readBuilderCode(`0x${MARKER}`)).toBeUndefined();
  });
});

describe("a wallet client built with the suffix", () => {
  it("ends vault calls with the ERC-8021 marker and keeps the original calldata as a prefix", async () => {
    const { wallet, sent } = recordingClient("bc_b7k3p9da");
    const plain = encodeFunctionData({ abi: walletAbi, functionName: "deposit" });
    const out = await sendWalletTx(wallet, VAULT, "deposit", [], { client: okReceipt });
    expect(out.ok).toBe(true);
    expect(sent[0]!.data!.endsWith(MARKER)).toBe(true);
    expect(sent[0]!.data!.startsWith(plain)).toBe(true);
    expect(readBuilderCode(sent[0]!.data!)).toBe("bc_b7k3p9da");
  });
  it("sends byte-identical calldata when no code is set", async () => {
    const { wallet, sent } = recordingClient(undefined);
    await sendWalletTx(wallet, VAULT, "deposit", [], { client: okReceipt });
    expect(sent[0]!.data).toBe(encodeFunctionData({ abi: walletAbi, functionName: "deposit" }));
  });
  it("never appends the suffix to a contract deployment", async () => {
    const { wallet, sent } = recordingClient("bc_b7k3p9da");
    const a = { bytecode: "0x6080" as Hex, owner: AGENT as Hex, agent: AGENT as Hex, router: VAULT as Hex, weth: VAULT as Hex, perTradeLimit: 1n, dailyCap: 2n };
    await deployWallet(wallet, a, okReceipt);
    expect(sent[0]!.to).toBeUndefined();
    expect(sent[0]!.data!.endsWith(MARKER)).toBe(false);
    expect(readBuilderCode(sent[0]!.data!)).toBeUndefined();
  });
});

describe("makeWalletClient", () => {
  const KEY = `0x${"ab".repeat(32)}`;
  it("carries the suffix for a valid code and none otherwise", () => {
    expect((makeWalletClient(KEY, "bc_b7k3p9da") as { dataSuffix?: unknown }).dataSuffix).toBe(DOCUMENTED);
    expect((makeWalletClient(KEY, "") as { dataSuffix?: unknown }).dataSuffix).toBeUndefined();
    expect((makeWalletClient(KEY, "bad code") as { dataSuffix?: unknown }).dataSuffix).toBeUndefined();
  });
});
