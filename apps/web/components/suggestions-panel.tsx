"use client";

import { useState } from "react";
import { ErrorNote, OkNote } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, fmt, timeAgo, useAction, usePoll, type Poll } from "@/lib/client";
import type { Proposal } from "@/lib/types";

/**
 * One suggestion. Decline changes nothing. Accept is a proposal until the owner
 * confirms the changed card, the same confirm step as any card.
 */
function SuggestionItem({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const action = useAction();
  const [confirming, setConfirming] = useState(false);

  const answer = (accept: boolean) =>
    action.run(async () => {
      await api(`/proposals/${p.id}`, "POST", accept ? { accept: true, confirmed: true } : { accept: false });
      setConfirming(false);
      onDone();
      return accept ? "Card changed. The agent logs the change to HCS." : "Suggestion declined. Nothing changed.";
    });

  return (
    <li className="space-y-2 rounded-md border p-3">
      <p className="text-sm">{p.reason}</p>
      <p className="text-muted-foreground text-xs">
        Size {fmt(p.change.from)} HBAR → {fmt(p.change.to)} HBAR · suggested {timeAgo(p.createdAt)} · a fixed rule, not a model
      </p>
      {confirming ? (
        <div role="alertdialog" aria-label="Confirm the changed card" className="border-ask/50 bg-ask/10 space-y-2 rounded-md border px-3 py-2">
          <p className="text-sm font-medium">Confirm the card after the change</p>
          <dl className="space-y-1 text-sm">
            <div>
              <dt className="text-muted-foreground text-xs">Now</dt>
              <dd className="line-through decoration-1 opacity-70">{p.currentSentence}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">After</dt>
              <dd>{p.proposedSentence}</dd>
            </div>
          </dl>
          <p className="text-muted-foreground text-xs">
            Only the size changes. The card stays {p.cardStatus}; it still runs only inside your Charter and the vault&apos;s limits. Nothing is sent to Hedera now.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={action.busy} onClick={() => answer(true)}>
              {action.busy ? "Saving…" : "Confirm this card"}
            </Button>
            <Button variant="ghost" disabled={action.busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={action.busy} onClick={() => setConfirming(true)}>
            Review and accept
          </Button>
          <Button variant="ghost" disabled={action.busy} onClick={() => answer(false)}>
            {action.busy ? "Declining…" : "Decline"}
          </Button>
        </div>
      )}
      <ErrorNote>{action.error}</ErrorNote>
      <OkNote>{action.note}</OkNote>
    </li>
  );
}

/** Rule changes the agent suggests after you reject a card's asks twice. Each is only a proposal. */
export function SuggestionsPanel({ proposals }: { proposals: Poll<{ proposals: Proposal[] }> }) {
  const list = proposals.data?.proposals ?? [];
  return (
    <Card id="suggestions">
      <CardHeader>
        <CardTitle>
          Suggestions
          {list.length > 0 && <span className="bg-ask ml-2 rounded-full px-2 py-0.5 text-xs text-white">{list.length}</span>}
        </CardTitle>
        <CardDescription>After you reject a card&apos;s asks twice, the agent may suggest one change. Nothing changes unless you accept and confirm it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {proposals.data === null && !proposals.error && <p className="text-muted-foreground text-sm">Loading suggestions…</p>}
        <ErrorNote>{proposals.error ? `Could not load suggestions: ${proposals.error}` : null}</ErrorNote>
        {proposals.data !== null && list.length === 0 && <p className="text-muted-foreground text-sm">No suggestions right now.</p>}
        {list.length > 0 && (
          <ul className="space-y-2">
            {list.map((p) => (
              <SuggestionItem key={p.id} p={p} onDone={proposals.refresh} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
