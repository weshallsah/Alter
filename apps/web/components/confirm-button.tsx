"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * A button for an action that sends a Hedera transaction. The first click shows what will
 * be sent and asks again; only "Yes, …" runs it. Every such action on the page uses this.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  question,
  busy,
  onConfirm,
  variant = "default",
  disabled,
}: {
  label: string;
  confirmLabel: string;
  /** What will happen and what it costs, in plain words. */
  question: ReactNode;
  busy: boolean;
  onConfirm: () => void | Promise<void>;
  variant?: "default" | "destructive" | "outline" | "secondary";
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button variant={variant} disabled={busy || disabled} onClick={() => setAsking(true)}>
        {busy ? "Sending to Hedera…" : label}
      </Button>
    );
  }
  return (
    <div role="alertdialog" aria-label={confirmLabel} className="border-ask/50 bg-ask/10 w-full space-y-2 rounded-md border px-3 py-2">
      <p className="text-sm font-semibold">Please confirm</p>
      <p className="text-sm">{question}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={variant === "destructive" ? "destructive" : "default"}
          disabled={busy}
          onClick={async () => {
            await onConfirm();
            setAsking(false);
          }}
        >
          {busy ? "Sending to Hedera… a few seconds" : confirmLabel}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
