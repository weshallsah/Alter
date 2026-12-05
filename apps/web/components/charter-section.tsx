"use client";

import { useEffect, useState } from "react";
import { ErrorNote, OkNote, SectionTitle } from "@/components/bits";
import { ConfirmButton } from "@/components/confirm-button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { api, useAction, type Poll } from "@/lib/client";
import { exampleToken, useConfig } from "@/lib/config";
import type { Charter, Status } from "@/lib/types";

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

/** With no saved Charter, the form starts from the limits the vault enforces now (read from the chain). */
const fromVault = (w: Status["wallet"]): CharterForm => ({
  allowed: "",
  banned: "",
  maxTrade: w ? String(w.perTradeLimit) : "",
  dailyCap: w ? String(w.dailyCap) : "",
  slippagePct: "1",
  statement: "",
});

const toForm = (c: Charter): CharterForm => ({
  allowed: c.allowedTokens.join(", "),
  banned: c.bannedTokens.join(", "),
  maxTrade: String(c.maxTradeAmount),
  dailyCap: String(c.dailyCapAmount),
  slippagePct: String(c.maxSlippageBps / 100),
  statement: c.statement,
});

/** The owner's limits. Saving writes them to the wallet contract and logs the Charter to HCS. */
export function CharterSection({ status }: { status: Poll<Status> }) {
  const charter = status.data?.charter ?? null;
  const [form, setForm] = useState<CharterForm>(() => fromVault(status.data?.wallet ?? null));
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const action = useAction();
  const config = useConfig().data;
  const example = exampleToken(config);
  const allowedNow = config?.tokens ?? [];

  // Fill the form from the saved Charter once per version, so polling never overwrites typing.
  useEffect(() => {
    if (charter && charter.version !== loadedVersion) {
      setForm(toForm(charter));
      setLoadedVersion(charter.version);
    }
  }, [charter, loadedVersion]);

  // No Charter yet: once the vault has been read, start from the limits it enforces.
  const wallet = status.data?.wallet ?? null;
  useEffect(() => {
    if (!charter && wallet && form.maxTrade === "" && form.dailyCap === "") setForm((f) => ({ ...f, ...fromVault(wallet), allowed: f.allowed, statement: f.statement }));
  }, [charter, wallet, form.maxTrade, form.dailyCap]);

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
      // Saving sends transactions, so it happens only through the confirm step below, never on Enter.
      onSubmit={(e) => e.preventDefault()}
    >
      <div className="space-y-1">
        <SectionTitle>Charter</SectionTitle>
        {charter ? (
          <span className="text-muted-foreground block text-xs">
            Version {charter.version} · hash {charter.hash.slice(0, 10)}…{" "}
            {charter.hcsSequence !== null ? `· on HCS as #${charter.hcsSequence}` : "· HCS entry pending"}
          </span>
        ) : (
          <span className="text-muted-foreground block text-xs">Not saved yet. The agent does nothing without one.</span>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="allowed">Allowed tokens</Label>
        <Input id="allowed" placeholder={example ? `for example ${example.tokenId}` : "0.0.x"} value={form.allowed} onChange={set("allowed")} />
        <p className="text-muted-foreground text-xs">
          Hedera token IDs, separated by commas.{" "}
          {allowedNow.length > 0
            ? `The vault allows now: ${allowedNow.map((t) => `${t.symbol} (${t.tokenId})`).join(", ")}.`
            : config
              ? "The vault allows no token yet."
              : ""}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="banned">Banned tokens</Label>
        <Input id="banned" placeholder="none" value={form.banned} onChange={set("banned")} />
      </div>
      <div className="grid grid-cols-3 items-end gap-2 lg:grid-cols-1 xl:grid-cols-3">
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
          placeholder={`Trade small amounts of ${example?.symbol ?? "one token"} with my HBAR. Ask me before anything large.`}
          value={form.statement}
          onChange={set("statement")}
        />
        <p className="text-muted-foreground text-xs">Kept with the Charter and included in its hash. Code never interprets it.</p>
      </div>
      <ConfirmButton
        busy={action.busy}
        label="Save Charter"
        confirmLabel="Yes, save and update the contract"
        question="Save these limits? Your owner key sends a transaction to the vault for each limit or token that changed (per-trade limit, daily cap, allowlist), then the Charter is written to HCS."
        onConfirm={save}
      />
      <ErrorNote>{action.error}</ErrorNote>
      <OkNote>{action.note}</OkNote>
    </form>
  );
}
