"use client";

import { CardBuilder } from "@/components/card-builder";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Poll } from "@/lib/client";
import type { Status } from "@/lib/types";

/**
 * The second way to make a card: describe it in plain text. The same compile-and-confirm
 * step runs in the chat. Nothing runs until the owner confirms.
 */
export function TeachPanel({ status, onSaved }: { status: Poll<Status>; onSaved?: () => void }) {
  return (
    <Card id="teach">
      <CardHeader>
        <CardTitle className="text-lg">Teach a card</CardTitle>
        <CardDescription>
          Another way to make a card: describe the rule. A model turns it into a card and asks when something is missing. Nothing runs until you confirm.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CardBuilder idPrefix="teach" llmConfigured={status.data?.llmConfigured ?? true} onSaved={onSaved} />
      </CardContent>
    </Card>
  );
}
