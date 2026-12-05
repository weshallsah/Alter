"use client";

import { User } from "@phosphor-icons/react";
import { useState } from "react";
import { cx } from "@/lib/cx";

const USER_AVATARS = 11;

/** FNV-1a over the canonical account ID, so one account always gets the same picture. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function avatarSrc(accountId: string): string {
  const n = hash(accountId.trim().toLowerCase()) % USER_AVATARS;
  return `/avatars/u${String(n).padStart(2, "0")}.webp`;
}

export const AGENT_AVATAR = "/avatars/agent.webp";

/** A round picture: the account's own, or the agent's fixed one. */
export function Avatar({
  accountId,
  agent,
  size = 44,
  className,
  label,
}: {
  accountId?: string | null;
  agent?: boolean;
  size?: 44 | 40 | 32 | 28 | 20 | 16;
  className?: string;
  /** Spoken name; decorative when left out. */
  label?: string;
}) {
  const [broken, setBroken] = useState(false);
  const src = agent ? AGENT_AVATAR : accountId ? avatarSrc(accountId) : null;
  const box = cx("relative inline-flex flex-none overflow-hidden rounded-full bg-tile-hi", className);
  if (!src || broken) {
    return (
      <span className={cx(box, "items-center justify-center text-sub")} style={{ width: size, height: size }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
        <User size={Math.round(size * 0.5)} weight="bold" />
      </span>
    );
  }
  return (
    <span className={box} style={{ width: size, height: size }}>
      <img src={src} alt={label ?? ""} width={size} height={size} draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />
    </span>
  );
}
