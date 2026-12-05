"use client";

import { useEffect, useState } from "react";
import { CharterSection } from "@/components/charter-section";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorNote, ExtLink, OkNote, Row, SectionTitle } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api, fmt, useAction, usePoll, type Poll } from "@/lib/client";
import type { Party, Status, VaultView } from "@/lib/types";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function PartyLine({ party }: { party: Party }) {
  return (
    <span className="block">
      {party.accountId && party.url ? <ExtLink href={party.url}>{party.accountId}</ExtLink> : "unknown account"}
      <span className="text-muted-foreground block font-mono text-xs" title={party.address}>
        {short(party.address)}
      </span>
    </span>
  );
}

/**
 * The agent's key on the vault: revoke it (setAgent(0)) or hand it to another address.
 * Both are owner transactions, so each needs a second click that says what it will do.
 */
function AgentKeyControls({ vault, onDone }: { vault: VaultView; onDone: () => void }) {
  const action = useAction();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [next, setNext] = useState("");
  const [confirmSet, setConfirmSet] = useState(false);

  const revoke = () =>
    action.run(async () => {
      const res = await api<{ txUrl: string }>("/wallet/agent/revoke", "POST", { confirm: "revoke" });
      setConfirmRevoke(false);
      onDone();
      return `Agent revoked. The contract now rejects every agent swap. Transaction: ${res.txUrl}`;
    });

  const setAgent = () =>
    action.run(async () => {
      const res = await api<{ txUrl: string; warning: string | null }>("/wallet/agent", "POST", { agent: next.trim(), confirm: true });
      setConfirmSet(false);
      setNext("");
      onDone();
      return `Agent set. Transaction: ${res.txUrl}${res.warning ? ` Note: ${res.warning}` : ""}`;
    });

  return (
    <div id="agent-key" className="space-y-2">
      <SectionTitle>Agent key</SectionTitle>
      {vault.agent ? (
        confirmRevoke ? (
          <div role="alertdialog" aria-label="Confirm revoking the agent" className="border-refuse/50 bg-refuse/10 space-y-2 rounded-md border px-3 py-2">
            <p className="text-sm">
              Revoke the agent {vault.agent.accountId ?? short(vault.agent.address)}? This sends setAgent(0) from your owner account. The contract will reject every
              agent swap until you set an agent again. Funds stay in the wallet.
            </p>
            <div className="flex gap-2">
              <Button variant="destructive" disabled={action.busy} onClick={revoke}>
                {action.busy ? "Revoking…" : "Yes, revoke the agent"}
              </Button>
              <Button variant="ghost" disabled={action.busy} onClick={() => setConfirmRevoke(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" disabled={action.busy} onClick={() => setConfirmRevoke(true)}>
            Revoke agent
          </Button>
        )
      ) : (
        <p className="text-sm">No agent: the key is revoked, so the agent cannot swap. Set one below to let it trade again.</p>
      )}

      <div className="space-y-1.5 pt-1">
        <Label htmlFor="newAgent">{vault.agent ? "Move the agent key to" : "Set the agent"}</Label>
        <Input
          id="newAgent"
          placeholder="0.0.12345 or 0x…"
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
            setConfirmSet(false);
          }}
        />
        {confirmSet ? (
          <div role="alertdialog" aria-label="Confirm setting the agent" className="border-ask/50 bg-ask/10 space-y-2 rounded-md border px-3 py-2">
            <p className="text-sm">
              Give the agent key to {next.trim()}? This sends setAgent from your owner account. Only that account will be able to call swap(), inside the limits
              above.
            </p>
            <div className="flex gap-2">
              <Button disabled={action.busy} onClick={setAgent}>
                {action.busy ? "Sending…" : "Yes, set this agent"}
              </Button>
              <Button variant="ghost" disabled={action.busy} onClick={() => setConfirmSet(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" disabled={action.busy || next.trim().length === 0} onClick={() => setConfirmSet(true)}>
            Set agent…
          </Button>
        )}
        <p className="text-muted-foreground text-xs">
          The worker trades with the account in AGENT_ACCOUNT_ID. Any other agent address stops it from trading until you set that account back.
        </p>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
      <OkNote>{action.note}</OkNote>
    </div>
  );
}

/** The vault as the chain sees it: every value is read from the contract or the mirror node. */
function SmartWallet({ vault }: { vault: VaultView }) {
  const usedPct = vault.dailyCap > 0 ? Math.min(100, (vault.spentToday / vault.dailyCap) * 100) : 0;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-muted-foreground text-xs">Balance</p>
        <p className="text-3xl font-semibold tabular-nums">
          {fmt(vault.balanceHbar)} <span className="text-muted-foreground text-base font-normal">HBAR</span>
        </p>
        {vault.tokens.map((t) => (
          <p key={t.tokenId} className="text-sm tabular-nums">
            + {fmt(t.amount)} {t.symbol} <span className="text-muted-foreground">({t.tokenId})</span>
          </p>
        ))}
      </div>

      <div className="space-y-1">
        <Row label="State">
          {vault.paused ? <span className="text-refuse font-medium">Paused: agent swaps rejected</span> : <span>Active</span>}
        </Row>
        <Row label="Vault ID">
          <ExtLink href={vault.url}>{vault.vaultId}</ExtLink>
          <span className="text-muted-foreground block font-mono text-xs" title={vault.address}>
            {short(vault.address)}
          </span>
        </Row>
        <Row label="Owner">
          <PartyLine party={vault.owner} />
        </Row>
        <Row label="Agent">
          {vault.agent ? (
            <>
              <PartyLine party={vault.agent} />
              {!vault.agent.isWorkerAgent && <span className="text-ask block text-xs">Not the worker&apos;s account: the worker cannot trade.</span>}
            </>
          ) : (
            <span className="text-refuse font-medium">Revoked</span>
          )}
        </Row>
        <Row label="Per-trade limit">
          <span className="tabular-nums">{fmt(vault.perTradeLimit)} HBAR</span>
        </Row>
        <Row label="Daily cap">
          <span className="tabular-nums">{fmt(vault.dailyCap)} HBAR</span>
        </Row>
        <Row label="Used today">
          <span className="tabular-nums">
            {fmt(vault.spentToday)} HBAR ({fmt(vault.remainingToday)} left)
          </span>
        </Row>
      </div>
      <div
        className="bg-secondary h-2 overflow-hidden rounded-full"
        role="progressbar"
        aria-label="Share of the daily cap used today"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(usedPct)}
      >
        <div className="bg-primary h-full" style={{ width: `${usedPct}%` }} />
      </div>
      <Row label="Allowlisted tokens">
        {vault.allowlist.length === 0 ? "none: the agent can buy nothing" : vault.allowlist.map((t) => `${t.symbol} (${t.tokenId})`).join(", ")}
      </Row>
      <p className="text-muted-foreground text-xs">
        Read from the contract through the Hedera mirror node. The daily count resets at 00:00 UTC. The contract checks pause, allowlist, per-trade limit and daily
        cap on every agent swap; it limits how much the agent can spend, not whether a trade is a good one.
      </p>
    </div>
  );
}

export function WalletPanel({ status }: { status: Poll<Status> }) {
  const s = status.data;
  const vaultPoll = usePoll<{ wallet: VaultView }>("/wallet", 10_000);
  const vault = vaultPoll.data?.wallet ?? null;
  const wallet = s?.wallet ?? null;
  const [amount, setAmount] = useState("");
  const action = useAction();
  const refreshAll = () => {
    status.refresh();
    vaultPoll.refresh();
  };

  const move = (kind: "deposit" | "withdraw") =>
    action.run(async () => {
      const n = Number(amount);
      if (!Number.isFinite(n) || n <= 0) throw new Error("Enter an amount of HBAR greater than 0.");
      await api(`/wallet/${kind}`, "POST", { amount: n });
      setAmount("");
      refreshAll();
      return kind === "deposit" ? `Deposited ${n} HBAR into the wallet.` : `Withdrew ${n} HBAR to the owner account.`;
    });

  // The Charter form stays folded away until the owner opens it, or until it is found that no Charter is saved yet.
  const [editOpen, setEditOpen] = useState(false);
  const noCharter = !!s && !s.charter;
  useEffect(() => {
    if (noCharter) setEditOpen(true);
  }, [noCharter]);
  const charter = s?.charter ?? null;
  const symbolOf = (tokenId: string) => wallet?.tokens.find((t) => t.tokenId === tokenId)?.symbol;

  return (
    <Card id="wallet">
      <CardHeader>
        <CardTitle className="text-lg">Agent smart wallet</CardTitle>
        <CardDescription>
          A contract you own that holds the agent&apos;s funds. The agent holds a scoped key: it can only call swap() inside the limits below, and you can revoke it at
          any time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!s && !status.error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {s && !wallet && !s.chainError && (
          <p className="text-sm">
            No wallet is configured yet. Deploy one with <code>pnpm --filter @alter/scripts deploy-wallet</code>, then
            restart the API.
          </p>
        )}

        <ErrorNote>{vaultPoll.error ? `Could not read the vault: ${vaultPoll.error}` : null}</ErrorNote>
        {wallet && !vault && !vaultPoll.error && <p className="text-muted-foreground text-sm">Reading the vault from Hedera…</p>}
        {vault && (
          <>
            <SmartWallet vault={vault} />
            <AgentKeyControls vault={vault} onDone={refreshAll} />
            <div id="move-funds" className="space-y-2">
              <SectionTitle>Move funds</SectionTitle>
              <Label htmlFor="amount">Amount in HBAR</Label>
              <Input
                id="amount"
                inputMode="decimal"
                placeholder="5"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <ConfirmButton
                  variant="secondary"
                  busy={action.busy}
                  disabled={!(Number(amount) > 0)}
                  label="Deposit"
                  confirmLabel={`Yes, deposit ${amount || "0"} HBAR`}
                  question={`Deposit ${amount} HBAR? Your owner account sends it to the vault ${vault.vaultId}.`}
                  onConfirm={() => move("deposit")}
                />
                <ConfirmButton
                  variant="outline"
                  busy={action.busy}
                  disabled={!(Number(amount) > 0)}
                  label="Withdraw"
                  confirmLabel={`Yes, withdraw ${amount || "0"} HBAR`}
                  question={`Withdraw ${amount} HBAR? Your owner key calls withdraw() on the vault; the HBAR goes to the owner account.`}
                  onConfirm={() => move("withdraw")}
                />
              </div>
              <ErrorNote>{action.error}</ErrorNote>
              <OkNote>{action.note}</OkNote>
              <p className="text-muted-foreground text-xs">
                Withdrawals always go to the owner account. The owner can withdraw at any time, also while paused.
              </p>
            </div>
          </>
        )}

        <hr />
        <div id="limits" className="space-y-2">
          <SectionTitle>Your limits</SectionTitle>
          {charter ? (
            <>
              <div className="space-y-1">
                <Row label="Max slippage">
                  <span className="tabular-nums">{fmt(charter.maxSlippageBps / 100, 2)}%</span>
                </Row>
                {charter.bannedTokens.length > 0 && (
                  <Row label="Banned tokens">
                    {charter.bannedTokens.map((id) => (symbolOf(id) ? `${symbolOf(id)} (${id})` : id)).join(", ")}
                  </Row>
                )}
              </div>
              <p className="text-muted-foreground text-xs">
                Charter version {charter.version}. Saving it updates the wallet&apos;s limits and allowlist on-chain first. Above the per-trade limit the agent
                must ask you. Slippage is checked by the agent, not the contract.
              </p>
            </>
          ) : (
            s && <p className="text-sm">No limits are saved yet. The agent does nothing without them.</p>
          )}
          <details open={editOpen} onToggle={(e) => setEditOpen(e.currentTarget.open)}>
            <summary className="text-sm underline decoration-dotted underline-offset-4 hover:decoration-solid">Edit limits (Charter)</summary>
            <div className="mt-3">
              <CharterSection status={status} />
            </div>
          </details>
        </div>
        <hr />

        {s && (
          <div className="space-y-1.5">
            <SectionTitle>On Hedera {s.network}</SectionTitle>
            {s.agent && (
              <Row label="Agent fee account">
                <ExtLink href={s.agent.url}>{s.agent.accountId}</ExtLink>
                <span className="text-muted-foreground block text-xs">{fmt(s.agent.balanceHbar, 2)} HBAR for fees</span>
              </Row>
            )}
            {s.owner && (
              <Row label="Owner account">
                <ExtLink href={s.owner.url}>{s.owner.accountId}</ExtLink>
              </Row>
            )}
            {s.topic && (
              <Row label="Decision log (HCS)">
                <ExtLink href={s.topic.url}>{s.topic.topicId}</ExtLink>
              </Row>
            )}
          </div>
        )}

        {s?.ownerKeyInBackend && (
          <p className="text-muted-foreground border-t pt-3 text-xs">
            Demo shortcut: owner actions on this page are signed with a {s.network} owner key held by the server. In a real
            product the owner would sign them in their own wallet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
