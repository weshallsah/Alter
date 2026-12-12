import { createPublicClient, createWalletClient, custom, type EIP1193Provider } from "viem";
import { baseSepolia } from "viem/chains";
import type { SendableTx, VaultDeployArgs, WalletBackend } from "./backend";
import { BASE_CHAIN_HEX, BASE_CHAIN_ID, BASE_RPC_URL, basescanRoot } from "./config";
import { CHOICE_KEY, discoverWallets, WALLETCONNECT_ID, type WalletOption } from "./discovery";
import { failedTx, revertDataOf } from "./revert";
import type { WcProvider } from "./walletconnect-provider";
// Pure helper (no node-only imports), imported by path like vault-bytecode below.
import { builderDataSuffix } from "../../../../packages/chain/src/builder-code";

/** The one signer Alter has: the owner's own wallet through an EIP-1193 provider, found in the browser (EIP-6963, window.ethereum) or reached by WalletConnect. No static key held by the app. */
export type Eip1193 = EIP1193Provider;

const CONNECTED = "alter.wallet.connected";
const PREFERRED_RDNS = ["io.metamask", "com.coinbase.wallet"];

export const NO_WALLET = "No browser wallet found. Install one (MetaMask, Rainbow, Coinbase Wallet) and reload this page, or connect with WalletConnect.";
export const WALLET_GONE = "That wallet is not available in this browser. Pick another, or use WalletConnect.";
export const WRONG_CHAIN = `Your wallet is on a different network. Alter works on Base Sepolia only (chain ${BASE_CHAIN_ID}), so nothing was signed or sent. Switch to Base Sepolia in your wallet and try again.`;

type Win = Pick<Window, "addEventListener" | "removeEventListener" | "dispatchEvent"> & { ethereum?: Eip1193 & { providers?: Eip1193[]; isMetaMask?: boolean; isCoinbaseWallet?: boolean } };

interface Announced {
  info: { rdns?: string; name?: string };
  provider: Eip1193;
}

/** EIP-6963 discovery (MetaMask or Coinbase Wallet first), falling back to window.ethereum. */
export async function findProvider(win: Win = window as unknown as Win, waitMs = 150): Promise<Eip1193> {
  const found: Announced[] = [];
  const onAnnounce = (e: Event) => {
    const d = (e as CustomEvent<Announced>).detail;
    if (d?.provider && typeof d.provider.request === "function") found.push(d);
  };
  win.addEventListener("eip6963:announceProvider", onAnnounce);
  try {
    win.dispatchEvent(new Event("eip6963:requestProvider"));
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  } finally {
    win.removeEventListener("eip6963:announceProvider", onAnnounce);
  }
  for (const rdns of PREFERRED_RDNS) {
    const hit = found.find((f) => f.info?.rdns === rdns);
    if (hit) return hit.provider;
  }
  if (found[0]) return found[0].provider;
  const eth = win.ethereum;
  if (!eth) throw new Error(NO_WALLET);
  // Several extensions can share window.ethereum as a list; MetaMask or Coinbase Wallet first.
  const list = Array.isArray(eth.providers) && eth.providers.length ? eth.providers : null;
  if (list) {
    const pick = (list as (Eip1193 & { isMetaMask?: boolean; isCoinbaseWallet?: boolean })[]).find((p) => p.isMetaMask) ?? list.find((p) => (p as { isCoinbaseWallet?: boolean }).isCoinbaseWallet) ?? list[0]!;
    return pick;
  }
  return eth;
}

const errorCode = (err: unknown): unknown => {
  const e = err as { code?: unknown; data?: { originalError?: { code?: unknown } }; cause?: { code?: unknown } } | null;
  return e?.code === 4902 || e?.data?.originalError?.code === 4902 || e?.cause?.code === 4902 ? 4902 : e?.code;
};

const lower = (a: string) => a.toLowerCase();

export const NOT_AUTHORIZED =
  "Your wallet has not authorized Alter for this account. Open the wallet, connect this site, select the account you signed in with, then try again.";

/**
 * EIP-1193 error 4100 means the wallet no longer lets this site use the account (locked, site disconnected, another account selected).
 * Ask once to connect again (the wallet shows its own prompt), retry the request, and if it still fails say what to do.
 */
export function withReauthorize(provider: Eip1193): Eip1193 {
  return {
    ...provider,
    request: async (args: { method: string; params?: unknown }) => {
      try {
        return await provider.request(args as never);
      } catch (err) {
        if (errorCode(err) !== 4100 || args.method === "eth_requestAccounts") throw err;
        try {
          await provider.request({ method: "eth_requestAccounts" } as never);
          return await provider.request(args as never);
        } catch (again) {
          if (errorCode(again) === 4001) throw again;
          throw new Error(NOT_AUTHORIZED);
        }
      }
    },
  } as Eip1193;
}

async function chainIdOf(provider: Eip1193): Promise<number> {
  const raw = (await provider.request({ method: "eth_chainId" })) as string | number;
  return typeof raw === "number" ? raw : Number(BigInt(raw));
}

/** Refuses (throws) unless the wallet is on Base Sepolia right now. Called before every signature and every send. */
export async function assertBaseSepolia(provider: Eip1193): Promise<void> {
  if ((await chainIdOf(provider)) !== BASE_CHAIN_ID) throw new Error(WRONG_CHAIN);
}

/** Asks the wallet to move to Base Sepolia, adding the chain first when it does not know it (error 4902); refuses if it stays elsewhere. */
export async function switchToBaseSepolia(provider: Eip1193): Promise<void> {
  if ((await chainIdOf(provider)) === BASE_CHAIN_ID) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_HEX }] });
  } catch (err) {
    if (errorCode(err) !== 4902) {
      if (errorCode(err) === 4001) throw err;
      throw new Error(WRONG_CHAIN);
    }
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: BASE_CHAIN_HEX,
          chainName: "Base Sepolia",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: [BASE_RPC_URL],
          blockExplorerUrls: [basescanRoot()],
        },
      ],
    });
  }
  await assertBaseSepolia(provider);
}

export interface InjectedOptions {
  provider?: Eip1193;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Receipt polling interval, ms. */
  pollMs?: number;
  /** Lists the wallets in this browser (EIP-6963). Tests inject their own. */
  discover?: () => Promise<WalletOption[]>;
  /** Builds the WalletConnect provider (loaded on demand). Tests inject their own; no relay connection is made here. */
  walletConnect?: () => Promise<WcProvider>;
}

export async function createInjectedBackend(opts: InjectedOptions = {}): Promise<WalletBackend> {
  const storage = opts.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  const fixed = opts.provider;
  let cached: Eip1193 | null = fixed ? withReauthorize(fixed) : null;
  let raw: Eip1193 | null = fixed ?? null;
  let active = "any";
  const discover = opts.discover ?? (() => discoverWallets());
  const loadWc = opts.walletConnect ?? (() => import("./walletconnect-provider").then((m) => m.createWalletConnectProvider()));
  const saved = () => storage?.getItem(CHOICE_KEY) || "any";

  /** The raw provider for a choice: "walletconnect", a wallet id from the picker, or "any" (the saved choice, else the best browser wallet). */
  async function resolve(choice: string): Promise<{ id: string; provider: Eip1193 }> {
    if (choice === "any") {
      const s = saved();
      if (s !== "any") return resolve(s).catch(async () => ({ id: "any", provider: await findProvider() }));
      return { id: "any", provider: await findProvider() };
    }
    if (choice === WALLETCONNECT_ID) return { id: choice, provider: (await loadWc()) as unknown as Eip1193 };
    const hit = (await discover()).find((w) => w.id === choice);
    if (!hit) throw new Error(WALLET_GONE);
    return { id: choice, provider: hit.provider as unknown as Eip1193 };
  }

  const getProvider = async (choice = "any") => {
    if (fixed) return cached!;
    if (cached && (choice === "any" || choice === active)) return cached;
    const next = await resolve(choice);
    raw = next.provider;
    active = next.id;
    // A wallet that ends its own session (WalletConnect) must not look connected on the next load.
    if (active === WALLETCONNECT_ID) (raw as unknown as WcProvider).on?.("disconnect", () => storage?.removeItem(CONNECTED));
    return (cached = withReauthorize(raw));
  };

  const clients = (provider: Eip1193, account: `0x${string}`) => ({
    wallet: createWalletClient({ account, chain: baseSepolia, transport: custom(provider) }),
    reader: createPublicClient({ chain: baseSepolia, transport: custom(provider), pollingInterval: opts.pollMs ?? 1000 }),
  });

  /** The wallet's current account must be the one the app thinks it is talking to. */
  async function guard(provider: Eip1193, account: string): Promise<`0x${string}`> {
    await assertBaseSepolia(provider);
    const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
    if (!accounts.some((a) => lower(a) === lower(account))) throw new Error(`Your wallet no longer shares ${account}. Connect it again.`);
    return lower(account) as `0x${string}`;
  }

  return {
    async restore() {
      if (!storage?.getItem(CONNECTED)) return null;
      try {
        const provider = await getProvider();
        const [first] = (await provider.request({ method: "eth_accounts" })) as string[];
        return first ? lower(first) : null;
      } catch {
        return null;
      }
    },
    async connect(preferred) {
      const provider = await getProvider(preferred);
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      if (!accounts?.[0]) throw new Error("Your wallet did not share an account.");
      await switchToBaseSepolia(provider);
      storage?.setItem(CONNECTED, "1");
      if (!fixed && active !== "any") storage?.setItem(CHOICE_KEY, active);
      return lower(accounts[0]);
    },
    async disconnect() {
      storage?.removeItem(CONNECTED);
      storage?.removeItem(CHOICE_KEY);
      const wc = raw as unknown as WcProvider | null;
      const was = active;
      cached = fixed ? cached : null;
      active = "any";
      // A WalletConnect session stays open on the relay until the provider ends it.
      if (wc && (was === WALLETCONNECT_ID || fixed) && typeof wc.disconnect === "function") await wc.disconnect().catch(() => {});
    },
    async signMessage(account, message) {
      const provider = await getProvider();
      const from = await guard(provider, account);
      return clients(provider, from).wallet.signMessage({ account: from, message });
    },
    async execute(account, tx: SendableTx) {
      const provider = await getProvider();
      const from = await guard(provider, account);
      const { wallet, reader } = clients(provider, from);
      // Base Builder Code attribution (ERC-8021) on vault and token calls; absent code, calldata is unchanged. Never on deploy.
      const dataSuffix = builderDataSuffix(process.env.NEXT_PUBLIC_BUILDER_CODE);
      const hash = await wallet.sendTransaction({ account: from, chain: baseSepolia, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas, ...(dataSuffix ? { dataSuffix } : {}) });
      const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success") {
        // Replay the call at the failed block to read the vault's custom error.
        const data = await reader
          .call({ account: from, to: tx.to, data: tx.data, value: tx.value, blockNumber: receipt.blockNumber })
          .then(() => null, revertDataOf);
        throw failedTx(new Error("The transaction reverted on Base Sepolia."), hash, data);
      }
      return hash;
    },
    async deploy(account, args: VaultDeployArgs) {
      const provider = await getProvider();
      const from = await guard(provider, account);
      const { wallet, reader } = clients(provider, from);
      // The bytecode file is a pure constant; @alter/chain's index pulls node-only code the browser bundle cannot take.
      const [{ VAULT_BYTECODE }, { walletAbi }] = await Promise.all([import("../../../../packages/chain/src/vault-bytecode"), import("@alter/chain/abi")]);
      const hash = await wallet.deployContract({
        abi: walletAbi,
        bytecode: VAULT_BYTECODE,
        // owner_ is the connected account, never anything else.
        args: [from, args.agent, args.router, args.weth, args.perTradeLimit, args.dailyCap],
        account: from,
        chain: baseSepolia,
      });
      const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success" || !receipt.contractAddress) throw failedTx(new Error("The vault deploy reverted on Base Sepolia."), hash, null);
      return { address: lower(receipt.contractAddress) as `0x${string}`, txHash: hash };
    },
  };
}
