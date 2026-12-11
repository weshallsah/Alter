"use client";

import { Coin } from "@phosphor-icons/react";
import { useState } from "react";
import { cx } from "@/lib/cx";
import { resolveTokenIcon } from "@/lib/token-icons";

/**
 * A token's logo in a circle, looked up by symbol; a token with no logo, or one that fails to load,
 * gets a black circle with a coin.
 */
export function TokenIcon({ symbol, size = 32, className }: { symbol?: string | null; /** Accepted so callers can pass it; logos are matched by symbol. */ tokenId?: string | null; size?: number; className?: string }) {
  const src = resolveTokenIcon({ symbol });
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
