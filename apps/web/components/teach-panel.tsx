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
        <CardTitle className="text-lg">Teach a habit</CardTitle>
        <CardDescription>
          Describe a buying rule in your own words. An AI model turns it into a habit and asks if something is missing. Nothing runs until you read it and
          confirm.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CardBuilder idPrefix="teach" llmConfigured={status.data?.llmConfigured ?? true} onSaved={onSaved} />
      </CardContent>
    </Card>
  );
}
