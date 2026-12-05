"use client";

import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { Illustration } from "@/components/illustration";
import { TextMorph } from "@/components/tray";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { isAccountId } from "@/lib/habits";
import type { Network } from "@/lib/types";
import type { Target } from "./use-habits";

const NETWORKS: Network[] = ["testnet", "mainnet"];

/** "Read an account": any Hedera account, read-only; the signed-in one is only the default. Re-key it to reset. */
export function AccountBar({
  initial,
  busy,
  onRead,
  className,
  children,
}: {
  initial: Target | null;
  busy: boolean;
  onRead: (t: Target) => void;
  className?: string;
  /** What the last read found, under the field. */
  children?: ReactNode;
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
    <Tile label="Read an account" className={className}>
      <Illustration name="habits-read" size={96} className="absolute top-4 right-4 md:top-5 md:right-6" />
      <TileHead title="Read an account" serif className="pr-24" />
      <p className="mt-2 max-w-[520px] pr-24 text-[15px] leading-[1.4] text-sub sm:pr-28">Alter reads its SaucerSwap swaps and finds the buys it repeats. Nothing is signed.</p>
      <form onSubmit={submit} aria-label="Account to learn from" className="mt-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex h-14 min-w-0 items-center gap-3 rounded-full bg-bg pr-2 pl-6 sm:flex-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
            <span className="flex-none text-[15px] text-sub">Account</span>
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
              className="min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-sub"
            />
            {advanced ? (
              <div role="radiogroup" aria-label="Network" className="flex flex-none gap-0.5 rounded-full bg-tile p-1" onKeyDown={moveNetwork}>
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
                      "h-8 rounded-full px-3 text-[13px] capitalize transition-colors duration-150",
                      network === n ? "bg-primary text-on-primary" : "text-sub hover:text-ink",
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            ) : null}
          </label>
          <button type="submit" className="pill pill-primary min-w-[164px]" disabled={busy}>
            <TextMorph>{busy ? "Reading" : "Read history"}</TextMorph>
          </button>
        </div>
        <p id="account-error" aria-live="polite" className="flex min-h-[26px] items-center px-6 text-[13px] text-refuse">
          {error ?? ""}
        </p>
      </form>
      {children}
    </Tile>
  );
}
