"use client";

import { Check, Copy } from "@phosphor-icons/react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { cx } from "@/lib/cx";

const InlineIdsContext = createContext(false);

/** Inside the chat nothing leaves the page: transaction and contract IDs show as text to copy, not links. */
export function InlineIds({ children }: { children: ReactNode }) {
  return <InlineIdsContext.Provider value={true}>{children}</InlineIdsContext.Provider>;
}

export const useInlineIds = () => useContext(InlineIdsContext);

/** An ID as plain text with a copy button beside it. */
export function CopyId({ id, label, className }: { id: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className={cx("inline-flex max-w-full items-center gap-1.5", className)}>
      {label ? <span className="flex-none">{label}</span> : null}
      <span className="min-w-0 truncate font-mono text-[13px] tabular-nums">{id}</span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(id).then(
            () => setCopied(true),
            () => {},
          );
        }}
        aria-label={copied ? `Copied ${id}` : `Copy ${id}`}
        title={copied ? "Copied" : "Copy"}
        className="inline-flex size-7 flex-none items-center justify-center rounded-full opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-current"
      >
        {copied ? <Check size={14} weight="bold" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
    </span>
  );
}
