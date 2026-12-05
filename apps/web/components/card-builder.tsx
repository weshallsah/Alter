"use client";

import { useState } from "react";
import { ErrorNote, OkNote, Row } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";
import { api, useAction } from "@/lib/client";
import { exampleToken, useConfig } from "@/lib/config";
import type { CardDraft, CompileResult } from "@/lib/types";

const pct = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

/** The CardInput the model and code produced, field by field, so the owner checks the numbers and not only the sentence. */
function CardFields({ card, symbol }: { card: CardDraft; symbol: string }) {
  const c = card.conditions;
  return (
    <div className="space-y-1 text-xs">
      <Row label="Token">
        {symbol} ({card.action.tokenOut})
      </Row>
      <Row label="Buys when the price moves">
        {pct(c.priceChangePct)} within {c.windowMin} min
      </Row>
      <Row label="Spends per buy">{card.action.sizeAmount} HBAR</Row>
      <Row label="Waits between buys">{c.minMinutesSinceLastTrade} min</Row>
      <Row label="Stops when this much of the wallet is in it">{c.maxExposurePct}%</Row>
    </div>
  );
}

/**
 * Describe a card in words, read what it became, confirm it. The one compile-and-confirm step,
 * used by Teach and by the chat. The model fills the card's fields and asks when one is missing;
 * the owner reads the card and every assumption, then confirms. Text never reaches the agent:
 * only the confirmed card does, through POST /cards, with the same checks as a card armed from a habit.
 */
export function CardBuilder({
  initialText = "",
  llmConfigured,
  onSaved,
  idPrefix,
  compact = false,
}: {
  initialText?: string;
  llmConfigured: boolean;
  onSaved?: () => void;
  /** Keeps field IDs unique when two builders are on the page. */
  idPrefix: string;
  compact?: boolean;
}) {
  const [text, setText] = useState(initialText);
  const [result, setResult] = useState<CompileResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const action = useAction();
  const config = useConfig();
  const token = exampleToken(config.data);

  const compile = () =>
    action.run(async () => {
      setResult(null);
      setConfirmed(false);
      setResult(await api<CompileResult>("/cards/compile", "POST", { text }));
    });

  const arm = () =>
    action.run(async () => {
      if (result?.status !== "ok" || !confirmed) return;
      await api("/cards", "POST", { ...result.card, confirmed: true });
      setText("");
      setResult(null);
      setConfirmed(false);
      onSaved?.();
      return "Done: the habit is on. The agent follows it, only inside your rules.";
    });

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-cardText`}>The habit, in your words</Label>
        <Textarea
          id={`${idPrefix}-cardText`}
          rows={compact ? 3 : undefined}
          placeholder={
            token
              ? `When ${token.symbol} falls 1% within 5 minutes, buy 1 HBAR of it. Wait 10 minutes between trades.`
              : "When <token> falls 1% within 5 minutes, buy 1 HBAR of it. Wait 10 minutes between trades."
          }
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
            setConfirmed(false);
          }}
        />
      </div>
      <Button variant="secondary" disabled={action.busy || text.trim().length < 3 || !llmConfigured} onClick={compile}>
        {action.busy && !result ? "Building…" : "Build the habit"}
      </Button>
      {!llmConfigured && <p className="text-muted-foreground text-xs">Building a habit from words needs an AI key (LLM_API_KEY in .env). Whoever runs Alter can add it.</p>}
      {config.data && config.data.tokens.length === 0 && !config.data.tokensError && (
        <p className="text-muted-foreground text-xs">Your rules allow no token yet. Add one under &quot;Change your rules&quot; first.</p>
      )}
      <ErrorNote>{config.data?.tokensError}</ErrorNote>

      {result?.status === "questions" && (
        <div role="status" className="border-ask/40 bg-ask/10 space-y-1 rounded-md border px-3 py-2 text-sm">
          <p className="font-medium">I need a bit more before I can build this habit:</p>
          <ul className="list-disc space-y-1 pl-5">
            {result.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">Add the answer to your text and build it again. Nothing was saved.</p>
        </div>
      )}

      {result?.status === "ok" && (
        <div className="space-y-3 rounded-md border px-3 py-3">
          <p className="text-muted-foreground text-xs">This is the habit that would run. Read it before you confirm.</p>
          <p className="text-sm font-medium">{result.sentence}</p>
          <CardFields card={result.card} symbol={result.tokenSymbol} />
          {result.assumptions.length > 0 ? (
            <div className="border-ask/40 bg-ask/10 rounded-md border px-3 py-2">
              <p className="text-xs font-medium">Things Alter filled in (you did not write these)</p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs">
                {result.assumptions.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">No assumptions: every value above comes from your text.</p>
          )}
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>I have read this habit{result.assumptions.length > 0 ? " and what Alter filled in" : ""}. Turn it on.</span>
          </label>
          <div className="flex gap-2">
            <Button disabled={action.busy || !confirmed} onClick={arm}>
              Confirm and turn on
            </Button>
            <Button variant="ghost" disabled={action.busy} onClick={() => setResult(null)}>
              Discard
            </Button>
          </div>
        </div>
      )}
      <ErrorNote>{action.error}</ErrorNote>
      <OkNote>{action.note}</OkNote>
    </div>
  );
}
