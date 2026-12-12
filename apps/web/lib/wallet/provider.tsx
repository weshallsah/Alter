"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { api } from "../client";
import type { Call, Me, Status, Vault } from "../types";
import { txUrl } from "../vault-calls";
import type { Preferred, SendableTx, WalletBackend } from "./backend";
import { registerVault } from "./register-vault";
import { vaultDeployArgs } from "./vault-deploy";
import { plainWalletError, txIdOf } from "./errors";
import { requestSignIn, signInSequence, type SignInRequest } from "./sign-in";

export type WalletStatus = "idle" | "connecting" | "signing" | "ready" | "error";

export interface Wallet {
  /** The connected wallet account, or the signed-in account after a reload. */
  account: string | null;
  me: Me | null;
  status: WalletStatus;
  error: string | null;
  /** False until the first /me answer, so the top bar can hold a skeleton instead of guessing. */
  checked: boolean;
  connect: (preferred?: Preferred) => Promise<string>;
  disconnect: () => Promise<void>;
  /** Fetches the nonce and the exact message, so the tray can show it before signing. */
  prepareSignIn: () => Promise<SignInRequest>;
  signIn: (prepared?: SignInRequest) => Promise<Me>;
  /**
   * `vault`: the contract the call must target; defaults to the signed-in vault, and to its old vault too while the
   * owner moves funds out of it (pass it for a vault just deployed).
   */
  signCall: (call: Call, opts?: { vault?: string | readonly string[] } & LateOpts) => Promise<string>;
  /**
   * The owner's wallet deploys a new vault (owner_ = the connected account) with these limits, then Alter's api is told
   * its address and transaction hash and verifies it on chain. Resolves to the saved vault.
   */
  deployVault: (limits: { perTradeEth: string; dailyEth: string }) => Promise<Vault>;
  /** Gives up on a wallet that never answered: the pending signature rejects and the status resets. */
  cancelSigning: () => void;
  refresh: () => Promise<Me | null>;
  /** Bumped when a wallet signs after Cancel and no `onLate` saved it, so vault views refetch. */
  lateSigns: number;
}

export interface LateOpts {
  /** Runs if the wallet signs after Cancel: the operation's own commit. */
  onLate?: (txId: string) => Promise<void> | void;
}

export const CANCELLED = "You cancelled. If your wallet still shows the request, decline it there.";

const WalletContext = createContext<Wallet | null>(null);

export function useWallet(): Wallet {
  const wallet = useContext(WalletContext);
  if (!wallet) throw new Error("useWallet needs <WalletProvider>");
  return wallet;
}

async function fetchMe(): Promise<Me | null> {
  const res = await fetch("/api/me", { cache: "no-store" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Could not check your sign-in (HTTP ${res.status}).`);
  return (await res.json()) as Me;
}

// The wallet code loads on first use or after first paint, never before.
const loadBackend = (): Promise<WalletBackend> => import("./injected-backend").then((m) => m.createInjectedBackend());

export function WalletProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [lateSigns, setLateSigns] = useState(0);
  const [account, setAccountState] = useState<string | null>(null);
  const accountRef = useRef<string | null>(null);
  const setAccount = useCallback((id: string | null) => {
    accountRef.current = id;
    setAccountState(id);
  }, []);
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<WalletStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const meRef = useRef<Me | null>(null);
  const cancels = useRef(new Set<(err: Error) => void>());
  const backendRef = useRef<Promise<WalletBackend> | null>(null);

  const backend = useCallback(() => {
    backendRef.current ??= loadBackend().catch((err) => {
      backendRef.current = null;
      throw err;
    });
    return backendRef.current;
  }, []);

  const applyMe = useCallback((next: Me | null) => {
    meRef.current = next;
    setMe(next);
    if (next) setAccount(next.accountId);
  }, [setAccount]);

  /** Races a wallet request against Cancel; nothing waits for a wallet that answers later, but `late` hears about it. */
  const cancellable = useCallback(<T,>(work: Promise<T>, late?: (value: T) => void): Promise<T> => {
    let wasCancelled = false;
    let reject!: (err: Error) => void;
    const cancelled = new Promise<never>((_, r) => {
      reject = (err) => {
        wasCancelled = true;
        r(err);
      };
    });
    cancels.current.add(reject);
    work.then(
      (value) => wasCancelled && late?.(value),
      () => {},
    );
    return Promise.race([work, cancelled]).finally(() => cancels.current.delete(reject));
  }, []);

  /** The wallet signed after the owner cancelled: say so, then save it or refresh what the app shows. */
  const signedLate = useCallback(
    async (txId: string, onLate?: LateOpts["onLate"]) => {
      toast({ title: "Your wallet signed after all.", view: { href: txUrl(txId), label: "View" } });
      try {
        if (onLate) return await onLate(txId);
        await api("/wallet/refresh", "POST").catch(() => {});
        setLateSigns((n) => n + 1);
      } catch (err) {
        toast({ title: `Your wallet signed after all, but Alter could not save it: ${(err as Error).message}`, tone: "error", view: { href: txUrl(txId), label: "View" } });
      }
    },
    [toast],
  );

  const cancelSigning = useCallback(() => {
    const pending = [...cancels.current];
    cancels.current.clear();
    pending.forEach((reject) => reject(Object.assign(new Error(CANCELLED), { cancelled: true })));
    setError(null);
    setStatus(meRef.current ? "ready" : "idle");
  }, []);

  const fail = useCallback((err: unknown): never => {
    if ((err as { cancelled?: boolean } | null)?.cancelled) throw err;
    const words = plainWalletError(err);
    setStatus("error");
    setError(words);
    // Keeps the failed transaction's ID so the error toast can link it on Basescan.
    const txId = txIdOf(err);
    throw Object.assign(new Error(words), txId ? { txId } : {});
  }, []);

  const refresh = useCallback(async () => {
    const next = await fetchMe();
    applyMe(next);
    return next;
  }, [applyMe]);

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((next) => {
        if (!alive) return;
        applyMe(next);
        setStatus(next ? "ready" : "idle");
        // Warm the signer once the page is up, so the first signature does not wait on the bundle.
        if (next) {
          const warm = () => void backend().catch(() => {});
          if ("requestIdleCallback" in window) requestIdleCallback(warm, { timeout: 4000 });
          else setTimeout(warm, 1500);
        }
      })
      .catch(() => {})
      .finally(() => alive && setChecked(true));
    return () => {
      alive = false;
    };
  }, [applyMe, backend]);

  const connect = useCallback(
    async (preferred: Preferred = "any") => {
      setStatus("connecting");
      setError(null);
      try {
        const id = await (await backend()).connect(preferred);
        setAccount(id);
        setStatus(meRef.current ? "ready" : "idle");
        return id;
      } catch (err) {
        return fail(err);
      }
    },
    [backend, fail, setAccount],
  );

  const prepareSignIn = useCallback(async () => {
    const id = accountRef.current;
    if (!id) throw new Error("Connect a wallet first.");
    try {
      return await requestSignIn((path, body) => api(path, "POST", body), id);
    } catch (err) {
      return fail(err);
    }
  }, [fail]);

  const signIn = useCallback(
    async (prepared?: SignInRequest) => {
      const id = accountRef.current;
      if (!id) throw new Error("Connect a wallet first.");
      setStatus("signing");
      setError(null);
      try {
        const b = await backend();
        const next = await cancellable(
          signInSequence(
            {
              post: (path, body) => api(path, "POST", body),
              get: (path) => api(path),
              signMessage: (id, message) => b.signMessage(id, message),
            },
            id,
            prepared,
          ),
        );
        applyMe(next);
        setStatus("ready");
        return next;
      } catch (err) {
        return fail(err);
      }
    },
    [applyMe, backend, cancellable, fail],
  );

  const disconnect = useCallback(async () => {
    setError(null);
    await api("/auth/logout", "POST").catch(() => {});
    if (backendRef.current) await (await backendRef.current.catch(() => null))?.disconnect().catch(() => {});
    applyMe(null);
    setAccount(null);
    setStatus("idle");
  }, [applyMe, setAccount]);

  const execute = useCallback(
    async (build: () => Promise<SendableTx>, onLate?: LateOpts["onLate"]) => {
      const signedIn = meRef.current;
      if (!signedIn) throw new Error("Sign in with your wallet first.");
      setStatus("signing");
      setError(null);
      try {
        // Built (and checked) before the wallet is asked anything.
        const tx = await build();
        const txId = await cancellable(
          (async () => {
            const b = await backend();
            const connected = (await b.restore()) ?? (await b.connect("any"));
            setAccount(connected);
            if (connected.toLowerCase() !== signedIn.accountId.toLowerCase()) {
              throw new Error(`Your wallet is on ${connected}, but you signed in as ${signedIn.accountId}. Switch accounts in your wallet.`);
            }
            return b.execute(connected, tx);
          })(),
          (late) => void signedLate(late, onLate),
        );
        setStatus("ready");
        return txId;
      } catch (err) {
        return fail(err);
      }
    },
    [backend, cancellable, fail, setAccount, signedLate],
  );

  const signCall = useCallback(
    (call: Call, opts?: { vault?: string | readonly string[] } & LateOpts) =>
      execute(async () => {
        const me = meRef.current;
        const vaults = opts?.vault ? (typeof opts.vault === "string" ? [opts.vault] : opts.vault) : [me?.vault?.contractId, me?.vault?.movingFrom?.contractId];
        return (await import("./transactions")).callTx(call, vaults);
      }, opts?.onLate),
    [execute],
  );

  const deployVault = useCallback(
    async (limits: { perTradeEth: string; dailyEth: string }) => {
      const signedIn = meRef.current;
      if (!signedIn) throw new Error("Sign in with your wallet first.");
      setStatus("signing");
      setError(null);
      try {
        const status = await api<Status>("/status");
        // Built (and checked) before the wallet is asked anything.
        const args = vaultDeployArgs({ agent: (status.agent as { address?: string; accountId?: string } | null)?.address ?? status.agent?.accountId, ...limits });
        const deployed = await cancellable(
          (async () => {
            const b = await backend();
            const connected = (await b.restore()) ?? (await b.connect("any"));
            setAccount(connected);
            if (connected.toLowerCase() !== signedIn.accountId.toLowerCase()) {
              throw new Error(`Your wallet is on ${connected}, but you signed in as ${signedIn.accountId}. Switch accounts in your wallet.`);
            }
            return b.deploy(connected, args);
          })(),
        );
        const vault = await registerVault(deployed.address, deployed.txHash);
        setStatus("ready");
        return vault;
      } catch (err) {
        return fail(err);
      }
    },
    [backend, cancellable, fail, setAccount],
  );

  const value = useMemo<Wallet>(
    () => ({
      account,
      me,
      status,
      error,
      checked,
      connect,
      disconnect,
      prepareSignIn,
      signIn,
      signCall,
      deployVault,
      cancelSigning,
      refresh,
      lateSigns,
    }),
    [account, me, status, error, checked, connect, disconnect, prepareSignIn, signIn, signCall, deployVault, cancelSigning, refresh, lateSigns],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
