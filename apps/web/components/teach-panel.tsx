"use client";

import { useEffect, useState } from "react";
import { ErrorNote, OkNote, SectionTitle } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { api, useAction, usePoll, type Poll } from "@/lib/client";
import type { CardRow, Charter, CompileResult, ProposalRow, Status } from "@/lib/types";

const splitIds = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

interface CharterForm {
  allowed: string;
  banned: string;
  maxTrade: string;
  dailyCap: string;
  slippagePct: string;
  statement: string;
}

const EMPTY: CharterForm = { allowed: "", banned: "", maxTrade: "2", dailyCap: "10", slippagePct: "1", statement: "" };

const toForm = (c: Charter): CharterForm => ({
  allowed: c.allowedTokens.join(", "),
  banned: c.bannedTokens.join(", "),
  maxTrade: String(c.maxTradeAmount),
  dailyCap: String(c.dailyCapAmount),
  slippagePct: String(c.maxSlippageBps / 100),
  statement: c.statement,
});

function CharterSection({ status }: { status: Poll<Status> }) {
  const charter = status.data?.charter ?? null;
  const [form, setForm] = useState<CharterForm>(EMPTY);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const action = useAction();

  // Fill the form from the saved Charter once per version, so polling never overwrites typing.
  useEffect(() => {
    if (charter && charter.version !== loadedVersion) {
      setForm(toForm(charter));
      setLoadedVersion(charter.version);
    }
  }, [charter, loadedVersion]);

  const set = (key: keyof CharterForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const save = () =>
    action.run(async () => {
      const res = await api<{ charter: Charter; unchanged: boolean; onChain: { action: string }[] | null }>("/charter", "POST", {
        allowedTokens: splitIds(form.allowed),
        bannedTokens: splitIds(form.banned),
        maxTradeAmount: Number(form.maxTrade),
        dailyCapAmount: Number(form.dailyCap),
        maxSlippageBps: Math.round(Number(form.slippagePct) * 100),
        statement: form.statement,
      });
      status.refresh();
      if (res.unchanged) return `Nothing changed. Charter version ${res.charter.version} is still current.`;
      const steps = res.onChain?.length ? ` Wallet contract updated: ${res.onChain.map((s) => s.action).join("; ")}.` : "";
      return `Saved Charter version ${res.charter.version}.${steps}`;
    });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center justify-between">
        <SectionTitle>Charter</SectionTitle>
        {charter ? (
          <span className="text-muted-foreground text-xs">
            Version {charter.version} · hash {charter.hash.slice(0, 10)}…{" "}
            {charter.hcsSequence !== null ? `· on HCS as #${charter.hcsSequence}` : "· HCS entry pending"}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">Not saved yet. The agent does nothing without one.</span>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="allowed">Allowed tokens</Label>
        <Input id="allowed" placeholder="for example 0.0.1183558" value={form.allowed} onChange={set("allowed")} />
        <p className="text-muted-foreground text-xs">Hedera token IDs, separated by commas. SAUCE on testnet is 0.0.1183558.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="banned">Banned tokens</Label>
        <Input id="banned" placeholder="none" value={form.banned} onChange={set("banned")} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="maxTrade">Per trade (HBAR)</Label>
          <Input id="maxTrade" inputMode="decimal" value={form.maxTrade} onChange={set("maxTrade")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dailyCap">Per day (HBAR)</Label>
          <Input id="dailyCap" inputMode="decimal" value={form.dailyCap} onChange={set("dailyCap")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="slippage">Max slippage (%)</Label>
          <Input id="slippage" inputMode="decimal" value={form.slippagePct} onChange={set("slippagePct")} />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Above the per-trade limit the agent must ask you. All amounts are HBAR; there is no dollar conversion.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="statement">In your own words</Label>
        <Textarea
          id="statement"
          placeholder="Trade small amounts of SAUCE with my HBAR. Ask me before anything large."
          value={form.statement}
          onChange={set("statement")}
        />
        <p className="text-muted-foreground text-xs">Kept with the Charter and included in its hash. Code never interprets it.</p>
      </div>
      <Button type="submit" disabled={action.busy}>
        {action.busy ? "Saving and updating the contract…" : "Save Charter"}
      </Button>
      <ErrorNote>{action.error}</ErrorNote>
      <OkNote>{action.note}</OkNote>
    </form>
  );
}

function TeachSection({ llmConfigured, onSaved }: { llmConfigured: boolean; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<CompileResult | null>(null);
  const action = useAction();

  const compile = () =>
    action.run(async () => {
      setResult(null);
      setResult(await api<CompileResult>("/cards/compile", "POST", { text }));
    });

  const approve = () =>
    action.run(async () => {
      if (result?.status !== "ok") return;
      await api("/cards", "POST", { ...result.card, arm: true });
      setText("");
      setResult(null);
      onSaved();
      return "Card approved and armed. The agent is now watching for it.";
    });

  return (
    <div className="space-y-3">
      <SectionTitle>Teach a pattern card</SectionTitle>
      <div className="space-y-1.5">
        <Label htmlFor="cardText">Describe the rule in plain language</Label>
        <Textarea
          id="cardText"
          placeholder="When SAUCE rises 0.5% within 1 minute, buy 1 HBAR of it. Wait at least 1 minute between trades."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <Button variant="secondary" disabled={action.busy || text.trim().length < 3 || !llmConfigured} onClick={compile}>
        {action.busy && !result ? "Reading…" : "Compile"}
      </Button>
      {!llmConfigured && <p className="text-muted-foreground text-xs">Compiling needs LLM_API_KEY in .env.</p>}

      {result?.status === "questions" && (
        <div className="border-ask/40 bg-ask/10 space-y-1 rounded-md border px-3 py-2 text-sm">
          <p className="font-medium">I need more before I can build this card:</p>
          <ul className="list-disc space-y-1 pl-5">
            {result.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">Add the answer to your text above and compile again. Nothing was saved.</p>
        </div>
      )}

      {result?.status === "ok" && (
        <div className="space-y-2 rounded-md border px-3 py-3">
          <p className="text-muted-foreground text-xs">This is the rule that will run. Read it before you approve.</p>
          <p className="text-sm font-medium">{result.sentence}</p>
          {result.notes.map((n) => (
            <p key={n} className="text-muted-foreground text-xs">
              {n}
            </p>
          ))}
          <div className="flex gap-2">
            <Button disabled={action.busy} onClick={approve}>
              Approve and arm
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

function ProposalBox({ proposal, onDone }: { proposal: ProposalRow; onDone: () => void }) {
  const action = useAction();
  const answer = (accept: boolean) =>
    action.run(async () => {
      await api(`/proposals/${proposal.id}`, "POST", { accept });
      onDone();
    });
  return (
    <div className="border-ask/40 bg-ask/10 mt-2 space-y-2 rounded-md border px-3 py-2 text-sm">
      <p className="font-medium">The agent suggests a change</p>
      <p>{proposal.reason}</p>
      <p>
        <span className="text-muted-foreground">New rule: </span>
        {proposal.proposedSentence}
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={action.busy} onClick={() => answer(true)}>
          Confirm change
        </Button>
        <Button size="sm" variant="outline" disabled={action.busy} onClick={() => answer(false)}>
          Keep as is
        </Button>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
    </div>
  );
}

function CardList({ cards, proposals }: { cards: Poll<{ cards: CardRow[] }>; proposals: Poll<{ proposals: ProposalRow[] }> }) {
  const action = useAction();
  const list = cards.data?.cards ?? null;

  const setStatus = (card: CardRow, status: CardRow["status"]) =>
    action.run(async () => {
      await api(`/cards/${card.id}/status`, "PATCH", { status });
      cards.refresh();
    });

  return (
    <div className="space-y-3">
      <SectionTitle>Your cards</SectionTitle>
      <ErrorNote>{action.error}</ErrorNote>
      {list === null && !cards.error && <p className="text-muted-foreground text-sm">Loading…</p>}
      {list?.length === 0 && <p className="text-muted-foreground text-sm">No cards yet. Teach one above; it arms when you approve it.</p>}
      <ul className="space-y-3">
        {list?.map((card) => {
          const armed = card.status === "armed";
          const proposal = proposals.data?.proposals.find((p) => p.cardId === card.id);
          return (
            <li key={card.id} className="rounded-md border px-3 py-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm">{card.sentence}</p>
                <Badge variant={armed ? "default" : "secondary"}>{armed ? "Armed" : card.status === "paused" ? "Off" : "Draft"}</Badge>
              </div>
              <p className="text-muted-foreground mt-1 text-xs">You wrote: “{card.sourceText}”</p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={action.busy}
                onClick={() => setStatus(card, armed ? "paused" : "armed")}
              >
                {armed ? "Turn off" : "Arm"}
              </Button>
              {proposal && (
                <ProposalBox
                  proposal={proposal}
                  onDone={() => {
                    proposals.refresh();
                    cards.refresh();
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function TeachPanel({ status }: { status: Poll<Status> }) {
  const cards = usePoll<{ cards: CardRow[] }>("/cards");
  const proposals = usePoll<{ proposals: ProposalRow[] }>("/proposals");
  return (
    <Card id="teach">
      <CardHeader>
        <CardTitle>Teach</CardTitle>
        <CardDescription>Your rules. The Charter sets the limits; cards say when to trade inside them.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <CharterSection status={status} />
        <hr />
        <TeachSection llmConfigured={status.data?.llmConfigured ?? true} onSaved={cards.refresh} />
        <hr />
        <ErrorNote>{cards.error}</ErrorNote>
        <CardList cards={cards} proposals={proposals} />
      </CardContent>
    </Card>
  );
}
