/** Finds the wallets in this browser (EIP-6963, then window.ethereum) so the owner can pick one. No viem, no WalletConnect: safe for the first bundle. */

export interface Eip1193Like {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
}

export interface WalletOption {
  /** Stable id: the EIP-6963 rdns (or uuid), "injected" for window.ethereum. */
  id: string;
  name: string;
  icon?: string;
  provider: Eip1193Like;
}

export const WALLETCONNECT_ID = "walletconnect";
export const CHOICE_KEY = "alter.wallet.choice";

type Win = Pick<Window, "addEventListener" | "removeEventListener" | "dispatchEvent"> & {
  ethereum?: Eip1193Like & { providers?: Eip1193Like[]; isMetaMask?: boolean; isCoinbaseWallet?: boolean };
};

interface Announced {
  info?: { rdns?: string; name?: string; icon?: string; uuid?: string };
  provider: Eip1193Like;
}

/** Every wallet that announces itself by EIP-6963, in announce order and without duplicates, then window.ethereum when nothing announced it. */
export async function discoverWallets(win: Win = window as unknown as Win, waitMs = 150): Promise<WalletOption[]> {
  const found: WalletOption[] = [];
  const onAnnounce = (e: Event) => {
    const d = (e as CustomEvent<Announced>).detail;
    if (!d?.provider || typeof d.provider.request !== "function") return;
    const id = d.info?.rdns || d.info?.uuid || d.info?.name || `wallet-${found.length}`;
    if (found.some((f) => f.id === id)) return;
    found.push({ id, name: d.info?.name || id, icon: d.info?.icon, provider: d.provider });
  };
  win.addEventListener("eip6963:announceProvider", onAnnounce);
  try {
    win.dispatchEvent(new Event("eip6963:requestProvider"));
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  } finally {
    win.removeEventListener("eip6963:announceProvider", onAnnounce);
  }
  const eth = win.ethereum;
  if (eth && !found.some((f) => f.provider === eth)) {
    const list = Array.isArray(eth.providers) && eth.providers.length ? eth.providers : [eth];
    const pick = list.find((p) => (p as { isMetaMask?: boolean }).isMetaMask) ?? list.find((p) => (p as { isCoinbaseWallet?: boolean }).isCoinbaseWallet) ?? list[0]!;
    if (!found.some((f) => f.provider === pick)) found.push({ id: "injected", name: "Browser wallet", provider: pick });
  }
  return found;
}
