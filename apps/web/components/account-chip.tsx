"use client";

import { ArrowUpRight, Check, Copy, Vault } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/avatar";
import { useAdvanced } from "@/lib/advanced";
import { shortAddress } from "@/lib/address";
import { cx } from "@/lib/cx";
import { basescanAddress, useWallet } from "@/lib/wallet";

type Kind = "account" | "vault" | "agent";

const SIZES = {
  sm: { avatar: 20, text: "text-[15px] leading-5", sub: "text-[13px] leading-[18px]" },
  md: { avatar: 32, text: "text-[16px] leading-5", sub: "text-[13px] leading-[18px]" },
} as const;

/**
 * An account as a face and a name: the same avatar as the top bar, "You" for the signed-in account, else the ID.
 * The vault gets a purple vault mark ("Your vault"), the agent its own avatar ("Alter agent").
 * Hover or focus shows copy and Basescan.
 */
export function AccountChip({
  id,
  size = "sm",
  kind = "account",
  href,
  actions = true,
  className,
}: {
  id: string;
  size?: "sm" | "md";
  kind?: Kind;
  /** Where Basescan opens; the account page by default. */
  href?: string;
  /** Copy and Basescan on hover or focus. */
  actions?: boolean;
  className?: string;
}) {
  const wallet = useWallet();
  const advanced = useAdvanced();
  const s = SIZES[size];
  const mine = kind === "account" && wallet.me?.accountId.toLowerCase() === id.toLowerCase();
  const name = kind === "vault" ? "Your vault" : kind === "agent" ? "Alter agent" : mine ? "You" : id;
  const named = name !== id;
  const shown = id.startsWith("0x") && id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
  const idText = (
    <span className={cx("tabular-nums", advanced && "font-mono text-[12px]")} title={shown !== id ? id : undefined}>
      {shown}
    </span>
  );

  return (
    <span className={cx("group/acct inline-flex min-w-0 items-center gap-2 rounded-full", className)} data-account={id}>
      {kind === "vault" ? (
        <span aria-hidden="true" className="inline-flex flex-none items-center justify-center rounded-full bg-purple text-on-pastel" style={{ width: s.avatar, height: s.avatar }}>
          <Vault size={Math.round(s.avatar * 0.6)} weight="bold" />
        </span>
      ) : (
        <Avatar agent={kind === "agent"} accountId={kind === "agent" ? undefined : id} size={s.avatar} />
      )}
      <span className={cx("flex min-w-0", size === "md" ? "flex-col" : "items-baseline gap-1.5")}>
        <span className={cx("truncate font-medium text-ink", s.text, !named && "tabular-nums")}>{named ? name : idText}</span>
        {named ? <span className={cx("truncate text-sub", s.sub)}>{idText}</span> : null}
      </span>
      {actions ? (
        // Takes no room until hover or focus opens it, so the chip sits snug beside its neighbours.
        <span className="-ml-2 grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover/acct:ml-0 group-hover/acct:grid-cols-[1fr] group-hover/acct:opacity-100 group-focus-within/acct:ml-0 group-focus-within/acct:grid-cols-[1fr] group-focus-within/acct:opacity-100 [@media(hover:none)]:ml-0 [@media(hover:none)]:grid-cols-[1fr] [@media(hover:none)]:opacity-100">
          <span className="flex min-w-0 items-center overflow-hidden">
            <CopyId text={id} />
            <a
              href={href ?? basescanAddress(id)}
              target="_blank"
              rel="noreferrer"
              aria-label={`${named ? name : shown} on Basescan`}
              className="inline-flex size-7 items-center justify-center rounded-full text-sub transition-colors hover:bg-tile-hi hover:text-ink focus-visible:outline-2 focus-visible:outline-ink"
            >
              <ArrowUpRight size={14} weight="bold" />
            </a>
          </span>
        </span>
      ) : null}
    </span>
  );
}

function CopyId({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : `Copy ${text}`}
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => {},
        )
      }
      className="inline-flex size-7 items-center justify-center rounded-full text-sub transition-colors hover:bg-tile-hi hover:text-ink focus-visible:outline-2 focus-visible:outline-ink"
    >
      {done ? <Check size={14} weight="bold" /> : <Copy size={14} />}
    </button>
  );
}
