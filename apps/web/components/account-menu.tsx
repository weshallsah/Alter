"use client";

import { ArrowSquareOut, Check, Copy, GearSix, Moon, SignOut, SlidersHorizontal } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/avatar";
import { DropdownMenu, type DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ProfileHeader } from "@/components/ui/profile-menu";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { setDark, useDark } from "@/lib/theme";
import { formatUsd } from "@/lib/money";
import { useUsdRate } from "@/lib/usd";
import { hbarBig } from "@/lib/vault-calls";
import { hashscanAccount, useWallet } from "@/lib/wallet";

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1/accounts/";

/** The account's own HBAR balance on testnet, read from the mirror while the menu is open. */
function useAccountHbar(accountId: string | null, active: boolean): number | null | undefined {
  const [hbar, setHbar] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!accountId || !active) return;
    let alive = true;
    fetch(`${MIRROR}${encodeURIComponent(accountId)}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(
        (b: { balance?: { balance?: number } }) => alive && setHbar(typeof b.balance?.balance === "number" ? b.balance.balance / 1e8 : null),
        () => alive && setHbar(null),
      );
    return () => {
      alive = false;
    };
  }, [accountId, active]);
  return hbar;
}

/** Signed in: the avatar in the top bar, and a small menu anchored to it. */
export function AccountMenu() {
  const wallet = useWallet();
  const advanced = useAdvanced();
  const dark = useDark();
  const [open, setOpen] = useState(false);
  const me = wallet.me;
  const hbar = useAccountHbar(me?.accountId ?? null, open);
  const usdPerHbar = useUsdRate();
  if (!me) return null;

  const items: DropdownMenuItem[] = [
    { label: "View on HashScan", icon: <ArrowSquareOut />, onSelect: () => window.open(hashscanAccount(me.accountId), "_blank", "noopener,noreferrer") },
    { label: "Advanced", icon: <SlidersHorizontal />, type: "switch", checked: advanced, keepOpen: true, divider: true, onSelect: () => setAdvanced(!advanced) },
    { label: "Dark mode", icon: <Moon />, type: "switch", checked: dark, keepOpen: true, onSelect: () => setDark(!dark) },
    { label: "Sign out", icon: <SignOut />, divider: true, onSelect: () => void wallet.disconnect() },
  ];

  return (
    <DropdownMenu
      align="end"
      width={300}
      open={open}
      onOpenChange={setOpen}
      aria-label="Account"
      items={items}
      header={
        <ProfileHeader
          avatar={<Avatar accountId={me.accountId} size={40} />}
          name="You"
          action={<CopyButton text={me.accountId} />}
          detail={<span className="tabular-nums">{me.accountId} · testnet</span>}
        >
          <p className="text-[13px] leading-[18px] text-sub">In your account</p>
          {hbar === undefined ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Reading…</p>
          ) : hbar === null ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Balance unavailable</p>
          ) : (
            <>
              <p className="money mt-0.5 text-[24px] leading-[28px] text-ink">{usdPerHbar === null ? "–" : formatUsd(hbar * usdPerHbar)}</p>
              <p className="text-[13px] leading-[18px] text-sub tabular-nums">{hbarBig(hbar)} HBAR</p>
            </>
          )}
        </ProfileHeader>
      }
      trigger={({ triggerProps }) => (
        <button type="button" className="flex-none rounded-full" aria-label={`Signed in as ${me.accountId}. Open account menu`} {...triggerProps}>
          <Avatar accountId={me.accountId} size={44} />
        </button>
      )}
    />
  );
}

/** Signed out: Advanced and the theme, behind a round settings button. */
export function SettingsMenu() {
  const advanced = useAdvanced();
  const dark = useDark();
  return (
    <DropdownMenu
      align="end"
      width={240}
      aria-label="Settings"
      items={[
        { label: "Advanced", icon: <SlidersHorizontal />, type: "switch", checked: advanced, keepOpen: true, onSelect: () => setAdvanced(!advanced) },
        { label: "Dark mode", icon: <Moon />, type: "switch", checked: dark, keepOpen: true, onSelect: () => setDark(!dark) },
      ]}
      trigger={({ triggerProps }) => (
        <button type="button" className="round-btn" aria-label="Settings" {...triggerProps}>
          <GearSix size={20} />
        </button>
      )}
    />
  );
}

/** Copies the text; the icon turns into a check for a moment. */
export function CopyButton({ text, label = "Copy account ID" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="inline-flex size-7 flex-none items-center justify-center rounded-full text-sub transition-colors duration-150 hover:bg-tile hover:text-ink"
      aria-label={done ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => {},
        );
      }}
    >
      {done ? <Check size={16} weight="bold" /> : <Copy size={16} />}
    </button>
  );
}
