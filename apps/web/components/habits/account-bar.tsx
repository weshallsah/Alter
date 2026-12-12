"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { Illustration } from "@/components/illustration";
import { TextMorph } from "@/components/tray";
import { isAccountId } from "@/lib/habits";
import type { Target } from "./use-habits";

/** "Read an account": any account address, read-only; the signed-in one is only the default. Re-key it to reset. */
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
  const [touched, setTouched] = useState(false);

  const valid = isAccountId(account);
  const error = touched && account.trim() !== "" && !valid ? "Type an account address like 0x1234…abcd (0x and 40 hex digits)." : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!valid || busy) return;
    onRead({ account: account.trim().toLowerCase() });
  }

  return (
    <Tile label="Read an account" className={className}>
      <Illustration name="habits-read" size={96} className="absolute top-4 right-4 md:top-5 md:right-6" />
      <TileHead title="Read an account" serif className="pr-24" />
      <p className="mt-2 max-w-[520px] pr-24 text-[15px] leading-[1.4] text-sub sm:pr-28">Alter reads the trades this wallet and its vault made on Base Sepolia and finds the buys it repeats. Nothing is signed.</p>
      <form onSubmit={submit} aria-label="Account to learn from" className="mt-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex h-14 min-w-0 items-center gap-3 rounded-full bg-bg pr-2 pl-6 sm:flex-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
            <span className="flex-none text-[15px] text-sub">Account</span>
            <input
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              onBlur={() => setTouched(true)}
                            autoComplete="off"
              spellCheck={false}
              placeholder="0x…"
              aria-invalid={error ? true : undefined}
              aria-describedby="account-error"
              className="min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-sub"
            />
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
