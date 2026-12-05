"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { TextMorph } from "@/components/tray";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { isAccountId } from "@/lib/habits";
import type { Network } from "@/lib/types";
import type { Target } from "./use-habits";

const NETWORKS: Network[] = ["testnet", "mainnet"];

/** Any Hedera account, read-only: the signed-in one is only the default. Re-key it to reset. */
export function AccountBar({
  initial,
  busy,
  onRead,
}: {
  initial: Target | null;
  busy: boolean;
  onRead: (t: Target) => void;
}) {
  const [account, setAccount] = useState(initial?.account ?? "");
  const [network, setNetwork] = useState<Network>(initial?.network ?? "testnet");
  const [touched, setTouched] = useState(false);
  const advanced = useAdvanced();

  const valid = isAccountId(account);
  const error = touched && account.trim() !== "" && !valid ? "Type an account ID like 0.0.1234." : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!valid || busy) return;
    onRead({ account: account.trim(), network });
  }

  function moveNetwork(e: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = network === "testnet" ? "mainnet" : "testnet";
    setNetwork(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-net="${next}"]`)?.focus();
  }

  return (
    <form onSubmit={submit} aria-label="Account to learn from">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="flex h-[52px] min-w-0 items-center gap-3 rounded-[16px] bg-field px-4 sm:flex-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
          <span className="flex-none text-[13px] text-sub">Account</span>
          <input
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            onBlur={() => setTouched(true)}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0.0.1234"
            aria-invalid={error ? true : undefined}
            aria-describedby="account-error"
            className="min-w-0 flex-1 bg-transparent font-mono text-[16px] text-ink outline-none placeholder:text-grey"
          />
          {advanced ? (
            <div role="radiogroup" aria-label="Network" className="flex flex-none gap-0.5 rounded-full bg-chip p-0.5" onKeyDown={moveNetwork}>
              {NETWORKS.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={network === n}
                  tabIndex={network === n ? 0 : -1}
                  data-net={n}
                  onClick={() => setNetwork(n)}
                  className={cx(
                    "h-[26px] rounded-full px-2.5 text-[13px] capitalize transition-colors duration-150",
                    network === n ? "bg-tray text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-sub hover:text-ink",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          ) : null}
        </label>
        <button type="submit" className="btn btn-fill h-[52px] min-w-[148px] px-6 transition-opacity disabled:opacity-60" disabled={busy}>
          <TextMorph>{busy ? "Reading" : "Read history"}</TextMorph>
        </button>
      </div>
      <p id="account-error" aria-live="polite" className="flex min-h-[26px] items-center text-[13px] text-refuse">
        {error ?? ""}
      </p>
    </form>
  );
}
