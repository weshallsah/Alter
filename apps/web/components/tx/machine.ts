"use client";

import { useCallback, useMemo, useState } from "react";
import { plainWalletError, txIdOf } from "@/lib/wallet/errors";

/** Every wallet signature walks these states. */
export type TxPhase = "review" | "waiting" | "sending" | "success" | "error";

export interface TxState {
  phase: TxPhase;
  /** 1-based call being signed, of `total`. */
  step: number;
  total: number;
  txIds: string[];
  error: string | null;
  /** The failed transaction, when it reached Base Sepolia. */
  failedTx: string | null;
}

export type TxEvent =
  | { type: "reset" }
  | { type: "review" }
  | { type: "sign"; step: number; total: number }
  | { type: "signed"; txId: string }
  | { type: "send" }
  | { type: "succeed" }
  | { type: "fail"; error: string; txId?: string | null };

export const initialTx: TxState = { phase: "review", step: 1, total: 1, txIds: [], error: null, failedTx: null };

/** The transitions, pure so they can be tested on their own. Signed IDs survive a failure, so a retry signs only the rest. */
export function txReducer(s: TxState, e: TxEvent): TxState {
  switch (e.type) {
    case "reset":
      return initialTx;
    case "review":
      return { ...s, phase: "review", error: null, failedTx: null };
    case "sign":
      return { ...s, phase: "waiting", step: e.step, total: e.total, error: null, failedTx: null };
    case "signed":
      return { ...s, phase: "sending", txIds: [...s.txIds, e.txId] };
    case "send":
      return { ...s, phase: "sending", error: null };
    case "succeed":
      return { ...s, phase: "success", error: null, failedTx: null };
    case "fail":
      return { ...s, phase: "error", error: e.error, failedTx: e.txId ?? null };
  }
}

export interface TxMachine extends TxState {
  reset: () => void;
  /** Back to review, keeping what was signed. */
  review: () => void;
  sign: (step: number, total: number) => void;
  signed: (txId: string) => void;
  send: () => void;
  succeed: () => void;
  /** Takes any thrown error and keeps its plain words and failed transaction. */
  fail: (err: unknown) => string;
}

/** The state machine for flows that drive their own signing (chat commands, the arm flow). */
export function useTxMachine(): TxMachine {
  const [state, setState] = useState<TxState>(initialTx);
  const send = useCallback((e: TxEvent) => setState((s) => txReducer(s, e)), []);
  const actions = useMemo(
    () => ({
      reset: () => send({ type: "reset" }),
      review: () => send({ type: "review" }),
      sign: (step: number, total: number) => send({ type: "sign", step, total }),
      signed: (txId: string) => send({ type: "signed", txId }),
      send: () => send({ type: "send" }),
      succeed: () => send({ type: "succeed" }),
      fail: (err: unknown) => {
        const words = plainWalletError(err);
        send({ type: "fail", error: words, txId: txIdOf(err) ?? null });
        return words;
      },
    }),
    [send],
  );
  return { ...state, ...actions };
}
