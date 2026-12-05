"use client";

import { useEffect, useState } from "react";
import { ErrorNote, OkNote, Row } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label, Textarea } from "@/components/ui/input";
import { api, useAction, type Poll } from "@/lib/client";
import { exampleToken, useConfig } from "@/lib/config";
import type { CardDraft, CompileResult, Status } from "@/lib/types";

const pct = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

/** The CardInput the model and code produced, field by field, so the owner checks the numbers and not only the sentence. */
function CardFields({ card, symbol }: { card: CardDraft; symbol: string }) {
  const c = card.conditions;
  return (
    <div className="space-y-1 text-xs">
      <Row label="Token">
        {symbol} ({card.action.tokenOut})
      </Row>
      <Row label="Trigger">
        {pct(c.priceChangePct)} within {c.windowMin} min
      </Row>
      <Row label="Spend per trade">{card.action.sizeAmount} HBAR</Row>
      <Row label="Wait after firing">{c.minMinutesSinceLastTrade} min</Row>
      <Row label="Stop at exposure">{c.maxExposurePct}% of the wallet</Row>
    </div>
  );
}

/**
 * The second way to make a card: describe it in plain text. The model fills the
 * card's fields and asks when one is missing; the owner reads the card and every
 * assumption, then confirms. Text never reaches the agent: only the confirmed card does,
 * and it runs through the same checks as a card armed from a habit.
 */
export function TeachPanel({
  status,
  onSaved,
  prefill,
}: {
  status: Poll<Status>;
  onSaved?: () => void;
  /** Text handed over from chat. It only fills the box: the owner still builds and confirms the card. */
  prefill?: { text: string; n: number } | null;
}) {
  const llmConfigured = status.data?.llmConfigured ?? true;
  const [text, setText] = useState("");
  const [result, setResult] = useState<CompileResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const action = useAction();
  const config = useConfig();
  const token = exampleToken(config.data);

  useEffect(() => {
    if (!prefill) return;
    setText(prefill.text);
    setResult(null);
    setConfirmed(false);
  }, [prefill]);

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
      return "Card confirmed and armed. It now runs inside your Charter, like a habit card.";
    });

  return (
    <Card id="teach">
      <CardHeader>
        <CardTitle className="text-lg">Teach a card</CardTitle>
        <CardDescription>
          Another way to make a card: describe the rule. A model turns it into a card and asks when something is missing. Nothing runs until you confirm.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="cardText">The rule, in your words</Label>
          <Textarea
            id="cardText"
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
          {action.busy && !result ? "Reading…" : "Build the card"}
        </Button>
        {!llmConfigured && <p className="text-muted-foreground text-xs">Building a card from text needs LLM_API_KEY in .env.</p>}
        {config.data && config.data.tokens.length === 0 && !config.data.tokensError && (
          <p className="text-muted-foreground text-xs">The vault allows no token yet. Add one to the Charter first.</p>
        )}
        <ErrorNote>{config.data?.tokensError}</ErrorNote>

        {result?.status === "questions" && (
          <div role="status" className="border-ask/40 bg-ask/10 space-y-1 rounded-md border px-3 py-2 text-sm">
            <p className="font-medium">I need more before I can build this card:</p>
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
            <p className="text-muted-foreground text-xs">This is the card that would run. Read it before you confirm.</p>
            <p className="text-sm font-medium">{result.sentence}</p>
            <CardFields card={result.card} symbol={result.tokenSymbol} />
            {result.assumptions.length > 0 ? (
              <div className="border-ask/40 bg-ask/10 rounded-md border px-3 py-2">
                <p className="text-xs font-medium">Assumptions (you did not write these)</p>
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
              <span>I have read this card{result.assumptions.length > 0 ? " and its assumptions" : ""}. Arm it.</span>
            </label>
            <div className="flex gap-2">
              <Button disabled={action.busy || !confirmed} onClick={arm}>
                Confirm and arm
              </Button>
              <Button variant="ghost" disabled={action.busy} onClick={() => setResult(null)}>
                Discard
              </Button>
            </div>
          </div>
        )}
        <ErrorNote>{action.error}</ErrorNote>
        <OkNote>{action.note}</OkNote>
      </CardContent>
    </Card>
  );
}
