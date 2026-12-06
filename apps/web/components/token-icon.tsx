"use client";

import { Coin } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { cx } from "@/lib/cx";
import { EMPTY_INDEX, type IconIndex, resolveTokenIcon } from "@/lib/token-icons";

// One request per page load, shared by every logo on it.
let pending: Promise<IconIndex> | null = null;
let loaded: IconIndex | null = null;

function loadIndex(): Promise<IconIndex> {
  pending ??= fetch("/tokens/icons")
    .then((r) => (r.ok ? (r.json() as Promise<IconIndex>) : EMPTY_INDEX))
    .then((i) => (loaded = i && typeof i === "object" && i.byId && i.bySymbol ? i : EMPTY_INDEX))
    .catch(() => {
      pending = null; // let the next logo try again
      return EMPTY_INDEX;
    });
  return pending;
}

/** The logo index, empty until /tokens/icons answers. */
export function useTokenIconIndex(): IconIndex {
  const [index, setIndex] = useState<IconIndex>(loaded ?? EMPTY_INDEX);
  useEffect(() => {
    if (loaded) return setIndex(loaded);
    let live = true;
    void loadIndex().then((i) => live && setIndex(i));
    return () => {
      live = false;
    };
  }, []);
  return index;
}

/** For tests: forget the fetched index. */
export function resetTokenIconCache() {
  pending = null;
  loaded = null;
}

/**
 * A token's logo in a circle, looked up by ID or symbol; a token with no logo, or one that fails to load,
 * gets a black circle with a coin.
 */
export function TokenIcon({ symbol, tokenId, size = 32, className }: { symbol?: string | null; tokenId?: string | null; size?: number; className?: string }) {
  const index = useTokenIconIndex();
  const src = resolveTokenIcon(index, { symbol, tokenId });
  const [broken, setBroken] = useState<string | null>(null);
  if (src && broken !== src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        draggable={false}
        onError={() => setBroken(src)}
        data-testid="token-icon"
        className={cx("flex-none rounded-full object-cover", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      data-testid="token-icon-fallback"
      className={cx("inline-flex flex-none items-center justify-center rounded-full bg-[#0a0a0a] text-white", className)}
      style={{ width: size, height: size }}
    >
      <Coin size={Math.round(size * 0.5)} aria-hidden="true" />
    </span>
  );
}
