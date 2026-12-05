"use client";

import { ArrowSquareOut, Check, Copy, GearSix, Moon, SignOut, SlidersHorizontal } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/avatar";
import { DropdownMenu, type DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ProfileHeader } from "@/components/ui/profile-menu";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { setDark, useDark } from "@/lib/theme";
import { formatUsd } from "@/lib/money";
import { useTokenPrices } from "@/lib/prices";
import { useUsdRate } from "@/lib/usd";
import { hbarBig } from "@/lib/vault-calls";
import { hashscanAccount, useWallet } from "@/lib/wallet";

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1/";

type Holdings = { hbar: number; tokens: { tokenId: string; symbol: string; amount: number }[] };

/** The account's HBAR and tokens on testnet, read from the mirror while the menu is open. */
function useAccountHoldings(accountId: string | null, active: boolean): Holdings | null | undefined {
  const [held, setHeld] = useState<Holdings | null | undefined>(undefined);
  useEffect(() => {
    if (!accountId || !active) return;
    let alive = true;
    const get = (path: string) =>
      fetch(`${MIRROR}${path}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(String(r.status))),
      );
    (async () => {
      const acct = (await get(`accounts/${encodeURIComponent(accountId)}`)) as { balance?: { balance?: number; tokens?: { token_id: string; balance: number }[] } };
      if (typeof acct.balance?.balance !== "number") throw new Error("no balance");
      const raw = (acct.balance.tokens ?? []).filter((t) => t.balance > 0);
      const tokens = await Promise.all(
        raw.map(async (t) => {
          const info = (await get(`tokens/${t.token_id}`).catch(() => null)) as { symbol?: string; decimals?: string } | null;
          const decimals = Number(info?.decimals ?? 0);
          return { tokenId: t.token_id, symbol: info?.symbol ?? t.token_id, amount: t.balance / 10 ** decimals };
        }),
      );
      return { hbar: acct.balance.balance / 1e8, tokens };
    })().then(
      (h) => alive && setHeld(h),
      () => alive && setHeld(null),
    );
    return () => {
      alive = false;
    };
  }, [accountId, active]);
  return held;
}

const amount = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: n >= 100 ? 2 : 4 });

/** Signed in: the avatar in the top bar, and a small menu anchored to it. */
export function AccountMenu() {
  const wallet = useWallet();
  const advanced = useAdvanced();
  const dark = useDark();
  const [open, setOpen] = useState(false);
  const me = wallet.me;
  const held = useAccountHoldings(me?.accountId ?? null, open);
  const usdPerHbar = useUsdRate();
  const prices = useTokenPrices(held ? held.tokens.map((t) => t.tokenId) : []);
  // Tokens count at their testnet pool price; one that can't be priced is left out and said so, never guessed
  const unpriced = held ? held.tokens.filter((t) => prices[t.tokenId]?.priceHbar == null) : [];
  const totalHbar = held ? held.hbar + held.tokens.reduce((n, t) => n + t.amount * (prices[t.tokenId]?.priceHbar ?? 0), 0) : 0;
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
          {held === undefined ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Reading…</p>
          ) : held === null ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Balance unavailable</p>
          ) : (
            <>
              <p className="money mt-0.5 text-[24px] leading-[28px] text-ink">{usdPerHbar === null ? "–" : formatUsd(totalHbar * usdPerHbar)}</p>
              <p className="text-[13px] leading-[18px] text-sub tabular-nums">
                {[`${hbarBig(held.hbar)} HBAR`, ...held.tokens.map((t) => `${amount(t.amount)} ${t.symbol}`)].join(" · ")}
              </p>
              {unpriced.length > 0 && (
                <p className="text-[12px] leading-[16px] text-sub">{unpriced.map((t) => t.symbol).join(", ")} not priced yet</p>
              )}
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
