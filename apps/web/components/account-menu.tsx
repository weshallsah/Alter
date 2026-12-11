"use client";

import { isTestStock, TEST_STOCK_NOTE } from "@/lib/disclaimers";
import { ArrowSquareOut, Check, Copy, GearSix, Moon, SignOut, SlidersHorizontal } from "@phosphor-icons/react";
import { erc20Abi } from "@alter/chain/abi";
import { useEffect, useState } from "react";
import { formatEther, formatUnits } from "viem";
import { Avatar } from "@/components/avatar";
import { DropdownMenu, type DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ProfileHeader } from "@/components/ui/profile-menu";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { setDark, useDark } from "@/lib/theme";
import { formatUsd } from "@/lib/money";
import { useTokenPrices } from "@/lib/prices";
import { shortAddress } from "@/lib/address";
import { browserClient } from "@/lib/rpc";
import { useVaultState } from "@/lib/vault-state";
import { useUsdRate } from "@/lib/usd";
import { ethBig } from "@/lib/vault-calls";
import { basescanAddress, useWallet } from "@/lib/wallet";

type Holdings = { eth: number; tokens: { tokenId: string; symbol: string; amount: number }[] };

/** The account's ETH (eth_getBalance) and the vault's allowed tokens it holds (ERC-20 balanceOf), read while the menu is open. */
function useAccountHoldings(accountId: string | null, tokenIds: string[], active: boolean): Holdings | null | undefined {
  const [held, setHeld] = useState<Holdings | null | undefined>(undefined);
  const key = tokenIds.join(",");
  useEffect(() => {
    if (!accountId || !active) return;
    let alive = true;
    const client = browserClient();
    (async () => {
      const wei = await client.getBalance({ address: accountId as `0x${string}` });
      const tokens = (
        await Promise.all(
          (key ? key.split(",") : []).map(async (tokenId) => {
            const address = tokenId as `0x${string}`;
            const [balance, decimals, symbol] = await Promise.all([
              client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [accountId as `0x${string}`] }),
              client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
              client.readContract({ address, abi: erc20Abi, functionName: "symbol" }).catch(() => tokenId),
            ]);
            return { tokenId, symbol, amount: Number(formatUnits(balance, decimals)) };
          }),
        )
      ).filter((t) => t.amount > 0);
      return { eth: Number(formatEther(wei)), tokens };
    })().then(
      (h) => alive && setHeld(h),
      () => alive && setHeld(null),
    );
    return () => {
      alive = false;
    };
  }, [accountId, key, active]);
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
  const { view } = useVaultState();
  const held = useAccountHoldings(me?.accountId ?? null, (view?.allowlist ?? []).map((t) => t.tokenId), open);
  const usdPerEth = useUsdRate();
  const prices = useTokenPrices(held ? held.tokens.map((t) => t.tokenId) : []);
  // Tokens count at their pool price; one that can't be priced is left out and said so, never guessed
  const unpriced = held ? held.tokens.filter((t) => prices[t.tokenId]?.priceEth == null) : [];
  const totalEth = held ? held.eth + held.tokens.reduce((n, t) => n + t.amount * (prices[t.tokenId]?.priceEth ?? 0), 0) : 0;
  if (!me) return null;

  const items: DropdownMenuItem[] = [
    { label: "View on Basescan", icon: <ArrowSquareOut />, onSelect: () => window.open(basescanAddress(me.accountId), "_blank", "noopener,noreferrer") },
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
          detail={<span className="tabular-nums">{shortAddress(me.accountId)} · Base Sepolia</span>}
        >
          <p className="text-[13px] leading-[18px] text-sub">In your account</p>
          {held === undefined ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Reading…</p>
          ) : held === null ? (
            <p className="mt-0.5 h-[46px] text-[15px] text-sub">Balance unavailable</p>
          ) : (
            <>
              <p className="money mt-0.5 text-[24px] leading-[28px] text-ink">{usdPerEth === null ? "–" : formatUsd(totalEth * usdPerEth)}</p>
              <p className="text-[13px] leading-[18px] text-sub tabular-nums">
                {[`${ethBig(held.eth)} ETH`, ...held.tokens.map((t) => `${amount(t.amount)} ${t.symbol}`)].join(" · ")}
              </p>
              {held.tokens.some((t) => isTestStock(t.symbol)) && <p className="text-[12px] leading-[16px] text-sub">tAAPL, tNVDA, tTSLA {TEST_STOCK_NOTE}</p>}
              {unpriced.length > 0 && (
                <p className="text-[12px] leading-[16px] text-sub">{unpriced.map((t) => t.symbol).join(", ")} not priced yet</p>
              )}
            </>
          )}
        </ProfileHeader>
      }
      trigger={({ triggerProps }) => (
        <button type="button" className="flex-none rounded-full" aria-label={`Signed in as ${shortAddress(me.accountId)}. Open account menu`} {...triggerProps}>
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
export function CopyButton({ text, label = "Copy account address" }: { text: string; label?: string }) {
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
