"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, onChanged } from "./client";
import { createPollGate } from "./poll-gate";
import type { ApprovalRow, VaultView } from "./types";
import { useWallet } from "./wallet";

const POLL_MS = 5000;

export interface VaultState {
  /** False until the wallet has answered /me. */
  checked: boolean;
  signedIn: boolean;
  hasVault: boolean;
  /** The on-chain view of the user's vault (GET /wallet); null before the first answer. */
  view: VaultView | null;
  viewError: string | null;
  /** Asks waiting for the owner's signature; null before the first answer. */
  pending: ApprovalRow[] | null;
  /** Why the inbox could not be read, while no answer has come; null once it reads. */
  pendingError: string | null;
  refresh: () => Promise<void>;
  /** Drop an answered ask right away, before the next poll confirms it. */
  dropPending: (id: string) => void;
}

const VaultStateContext = createContext<VaultState | null>(null);

export function useVaultState(): VaultState {
  const v = useContext(VaultStateContext);
  if (!v) throw new Error("useVaultState needs <VaultStateProvider>");
  return v;
}

/** One poller for the vault and the ask inbox, shared by the places, the rail badge and the paused note. */
export function VaultStateProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const vaultId = wallet.me?.vault?.contractId ?? null;
  const [view, setView] = useState<VaultView | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [pending, setPending] = useState<ApprovalRow[] | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const dropped = useRef(new Set<string>());
  const key = useRef(vaultId);
  const gate = useRef(createPollGate()).current;

  const load = useCallback(async (tick = false) => {
    const forVault = key.current;
    if (!forVault) return;
    const ticket = gate.start(tick);
    if (ticket === null) return;
    const [w, a] = await Promise.allSettled([
      api<{ wallet: VaultView }>("/wallet"),
      api<{ approvals: ApprovalRow[] }>("/approvals?status=pending"),
    ]);
    if (!gate.finish(ticket) || key.current !== forVault) return;
    if (w.status === "fulfilled") {
      setView(w.value.wallet);
      setViewError(null);
    } else setViewError((w.reason as Error).message);
    if (a.status === "fulfilled") {
      setPending(a.value.approvals.filter((x) => !dropped.current.has(x.id)));
      setPendingError(null);
    } else setPendingError((a.reason as Error).message);
  }, [gate]);

  useEffect(() => {
    key.current = vaultId;
    gate.reset();
    setView(null);
    setViewError(null);
    setPending(null);
    setPendingError(null);
    if (!vaultId) return;
    void load();
    const t = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(t);
  }, [vaultId, load, gate]);

  // Any write in the app (a chat block, a card, an approval) may have changed the vault: read it now.
  useEffect(() => (vaultId ? onChanged(() => void load()) : undefined), [vaultId, load]);

  // The wallet signed after a Cancel: the vault may have changed, so read it again now.
  const lateSigns = wallet.lateSigns ?? 0;
  useEffect(() => {
    if (lateSigns) void load();
  }, [lateSigns, load]);

  const dropPending = useCallback((id: string) => {
    dropped.current.add(id);
    setPending((p) => p?.filter((x) => x.id !== id) ?? p);
  }, []);

  const value = useMemo<VaultState>(
    () => ({
      checked: wallet.checked,
      signedIn: wallet.me !== null,
      hasVault: vaultId !== null,
      view,
      viewError,
      pending,
      pendingError,
      refresh: () => load(),
      dropPending,
    }),
    [wallet.checked, wallet.me, vaultId, view, viewError, pending, pendingError, load, dropPending],
  );

  return <VaultStateContext.Provider value={value}>{children}</VaultStateContext.Provider>;
}
