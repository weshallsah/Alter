"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { api, useAction } from "@/lib/client";
import type { ChatAnswer } from "@/lib/types";

/** Where on the page a cited record is shown. */
export function citationHref(ref: string): string {
  if (ref.startsWith("decision:")) return "#activity";
  if (ref.startsWith("card:")) return "#habits";
  if (ref.startsWith("charter:")) return "#wallet";
  return "#metrics";
}

interface Turn {
  question: string;
  reply: ChatAnswer;
}

/**
 * Ask the agent about trades, cards, policy and metrics. Read only: answers cite the
 * decision, card, Charter or metrics they come from, or say there is no record. Asking
 * for a card hands your words to Teach, where you build and confirm it.
 */
export function ChatPanel({ llmConfigured, onCardRequest }: { llmConfigured: boolean; onCardRequest: (text: string) => void }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const action = useAction();

  const ask = () =>
    action.run(async () => {
      const q = question.trim();
      const reply = await api<ChatAnswer>("/chat", "POST", { question: q });
      setTurns((t) => [{ question: q, reply }, ...t].slice(0, 10));
      setQuestion("");
    });

  return (
    <Card id="chat">
      <CardHeader>
        <CardTitle className="text-lg">Ask the agent</CardTitle>
        <CardDescription>
          Questions about trades, cards, your limits and metrics. Answers come only from Alter&apos;s records and cite them. Chat cannot trade or change anything.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim().length >= 2) void ask();
          }}
        >
          <Textarea
            aria-label="Your question"
            rows={2}
            placeholder="Why was my last trade refused? How much of today's cap is used?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={action.busy || question.trim().length < 2 || !llmConfigured}>
            {action.busy ? "Reading the records…" : "Ask"}
          </Button>
          {!llmConfigured && <p className="text-muted-foreground text-xs">Chat needs LLM_API_KEY in .env.</p>}
        </form>
        <ErrorNote>{action.error}</ErrorNote>
        {turns.length === 0 && !action.busy && <p className="text-muted-foreground text-sm">No questions yet.</p>}
        <ol className="space-y-3">
          {turns.map((t, i) => (
            <li key={`${turns.length - i}`} className="space-y-1.5 rounded-md border p-3 text-sm">
              <p className="text-muted-foreground text-xs">You asked: {t.question}</p>
              <p>{t.reply.answer}</p>
              {t.reply.citations.length > 0 && (
                <p className="flex flex-wrap gap-1.5 text-xs">
                  <span className="text-muted-foreground">From:</span>
                  {t.reply.citations.map((c) => (
                    <a key={c.ref} href={citationHref(c.ref)} className="bg-muted rounded px-1.5 py-0.5 hover:underline" title={c.ref}>
                      {c.label}
                    </a>
                  ))}
                </p>
              )}
              {t.reply.cardRequest && (
                <Button variant="outline" size="sm" onClick={() => onCardRequest(t.reply.cardRequest!)}>
                  Open in Teach to build and confirm
                </Button>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
