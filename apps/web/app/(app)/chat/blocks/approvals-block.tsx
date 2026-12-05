"use client";

import { AnimatePresence } from "motion/react";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/lib/hooks";
import { useVaultState } from "@/lib/vault-state";
import { ApprovalItem } from "../../approvals/approvals-inbox";
import { BlockHead } from "./bits";

/** What waits for your signature, with the same hold to sign and decline as the Approvals place. */
export function ApprovalsBlock() {
  const vault = useVaultState();
  const now = useNow(15_000);
  if (vault.hasVault && vault.pending === null) {
    if (vault.pendingError) {
      return (
        <article className="tile p-5 md:p-5" data-testid="chat-approvals">
          <BlockHead art="error" title="Couldn't load what waits for you" sub={vault.pendingError} />
          <button type="button" className="pill pill-secondary mt-4 w-full" onClick={() => void vault.refresh()}>
            Try again
          </button>
        </article>
      );
    }
    return <Skeleton height={220} radius={28} />;
  }
  const pending = vault.pending ?? [];
  if (!vault.hasVault || pending.length === 0) {
    return (
      <article className="tile p-5 md:p-5" data-testid="chat-approvals">
        <BlockHead art="ask" title="Nothing waits for you" sub="A trade over your per-trade limit waits here until you sign it or it expires." />
      </article>
    );
  }
  return (
    <ul aria-label="Waiting for your signature" className="flex flex-col gap-3" data-testid="chat-approvals">
      <AnimatePresence initial={false} mode="popLayout">
        {pending.map((a) => (
          <ApprovalItem key={a.id} approval={a} now={now} limit={vault.view?.perTradeLimit ?? null} narrow />
        ))}
      </AnimatePresence>
    </ul>
  );
}
