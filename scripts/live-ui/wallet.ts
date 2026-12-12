// Node side of the fake wallet: a throwaway account (in memory only) funded by the deployer. No key is ever printed or written.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import type { Page } from "@playwright/test";

export const RPC = "https://sepolia.base.org";
export const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC) });
export const scan = (h: string) => `https://sepolia.basescan.org/tx/${h}`;

/** Reads one variable from the repo-root .env inside this process. Returns undefined when absent. Never printed. */
function envValue(name: string): string | undefined {
  const text = readFileSync(new URL("../../.env", import.meta.url), "utf8");
  const m = new RegExp(`^${name}=(.*)$`, "m").exec(text);
  return m?.[1]?.trim().replace(/^["']|["']$/g, "");
}
export const deployerAccount = () => privateKeyToAccount(envValue("DEPLOYER_KEY") as Hex);

export interface Tx { label: string; hash: string; url: string }
export const txLog: Tx[] = [];

export class Throwaway {
  readonly account = privateKeyToAccount(generatePrivateKey());
  readonly client = createWalletClient({ account: this.account, chain: baseSepolia, transport: http(RPC) });
  get address(): Address { return this.account.address; }
  /** Vaults this account deployed during the run: emptied back into the account before the sweep. */
  readonly vaults: Address[] = [];

  async fund(wei: bigint) {
    const d = deployerAccount();
    const dc = createWalletClient({ account: d, chain: baseSepolia, transport: http(RPC) });
    const hash = await dc.sendTransaction({ to: this.address, value: wei });
    await pub.waitForTransactionReceipt({ hash });
    txLog.push({ label: `fund throwaway ${formatEther(wei)} ETH (deployer -> throwaway)`, hash, url: scan(hash) });
    return hash;
  }

  /** Withdraws the ETH of every vault this account deployed back into the account (the owner is the only one who can). */
  async recoverVaults() {
    for (const vault of this.vaults) {
      try {
        const bal = await pub.getBalance({ address: vault });
        if (bal === 0n) continue;
        const hash = await this.client.writeContract({ address: vault, abi: parseAbi(["function withdraw(uint256 amount)"]), functionName: "withdraw", args: [bal] });
        await pub.waitForTransactionReceipt({ hash });
        txLog.push({ label: `recover ${formatEther(bal)} ETH from the test vault (vault -> throwaway)`, hash, url: scan(hash) });
      } catch (e) { console.log("vault recovery failed", (e as Error).message.slice(0, 160)); }
    }
  }

  /** Sends everything back to the deployer, minus a reserve for the fee of the transfer itself. */
  async sweep() {
    await this.recoverVaults();
    const bal = await pub.getBalance({ address: this.address });
    const gasPrice = await pub.getGasPrice();
    const reserve = (gasPrice * 21000n * 3n) + parseEther("0.000005");
    if (bal <= reserve) return null;
    const to = deployerAccount().address;
    const est = await pub.estimateGas({ account: this.account, to, value: 1n });
    const fee = gasPrice * est * 2n;
    // leave room for the L1 data fee: try the full amount first, then back off
    for (const extra of [parseEther("0.000003"), parseEther("0.00001"), parseEther("0.00003")]) {
      try {
        const value = bal - fee - extra;
        if (value <= 0n) return null;
        const hash = await this.client.sendTransaction({ to, value, gas: est });
        await pub.waitForTransactionReceipt({ hash });
        txLog.push({ label: "sweep leftover (throwaway -> deployer)", hash, url: scan(hash) });
        return hash;
      } catch { /* try a bigger reserve */ }
    }
    return null;
  }

  /** The EIP-1193 request handler the page calls through window.__liveWallet. */
  async handle(method: string, params: unknown[] = []): Promise<unknown> {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts": return [this.address];
      case "eth_chainId": return "0x14a34";
      case "net_version": return "84532";
      case "wallet_switchEthereumChain": return null;
      case "personal_sign": {
        const [msg] = params as [Hex, Address];
        // the page sends hex-encoded utf8
        const text = Buffer.from(msg.slice(2), "hex").toString("utf8");
        return this.account.signMessage({ message: text });
      }
      case "eth_sendTransaction": {
        const tx = (params as Record<string, string>[])[0]!;
        const hash = await this.client.sendTransaction({
          to: (tx.to as Address) || undefined,
          data: tx.data as Hex | undefined,
          value: tx.value ? BigInt(tx.value) : undefined,
          gas: tx.gas ? BigInt(tx.gas) : undefined,
        } as never);
        txLog.push({ label: `wallet tx${tx.to ? ` to ${tx.to}` : " (contract deploy)"} @ ${new Date().toISOString().slice(11, 19)}`, hash, url: scan(hash) });
        if (!tx.to) void pub.waitForTransactionReceipt({ hash }).then((r) => { if (r.contractAddress) this.vaults.push(r.contractAddress); }, () => {});
        return hash;
      }
      default:
        return (pub as unknown as { request(a: unknown): Promise<unknown> }).request({ method, params });
    }
  }
}

/** Installs the fake wallet (EIP-6963 + window.ethereum) in every page of the context. */
export async function installWallet(page: Page, w: Throwaway) {
  await page.exposeFunction("__liveWalletNode", async (method: string, params: unknown[]) => {
    try { return { result: await w.handle(method, params) }; }
    catch (e) { const err = e as { code?: number; shortMessage?: string; message?: string }; return { error: { code: err.code ?? -32000, message: (err.shortMessage || err.message || "failed").slice(0, 300) } }; }
  });
  await page.addInitScript((address: string) => {
    const provider = {
      isMetaMask: true,
      async request(args: { method: string; params?: unknown[] }) {
        const r = await (window as any).__liveWalletNode(args.method, args.params ?? []);
        if (r.error) { const e: any = new Error(r.error.message); e.code = r.error.code; throw e; }
        return r.result;
      },
      on() {}, removeListener() {},
    };
    (window as any).ethereum = provider;
    const info = { uuid: "5b1f0d1e-0000-4000-8000-00000000a1ee", name: "Live Test Wallet", icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNiIgZmlsbD0iIzExMSIvPjwvc3ZnPg==", rdns: "test.alter.live" };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
    void address;
  }, w.address);
}
