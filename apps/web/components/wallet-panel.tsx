"use client";

import { useEffect, useState } from "react";
import { CharterSection } from "@/components/charter-section";
import { ConfirmButton } from "@/components/confirm-button";
import { Empty, ErrorNote, ExtLink, Loading, OkNote, Row, SectionTitle, Term } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api, fmt, useAction, usePoll, type Poll } from "@/lib/client";
import { FEES } from "@/lib/plain";
import type { Party, Status, VaultView } from "@/lib/types";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ACCOUNT = "A Hedera account ID, like 0.0.12345. The link opens it on HashScan, a public site where anyone can check Hedera accounts and transactions.";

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
      return `Done: the agent's access is removed and it can no longer buy anything. Your money stays in the wallet. Transaction: ${res.txUrl}`;
    });

  const setAgent = () =>
    action.run(async () => {
      const res = await api<{ txUrl: string; warning: string | null }>("/wallet/agent", "POST", { agent: next.trim(), confirm: true });
      setConfirmSet(false);
      setNext("");
      onDone();
      return `Done: that account can now buy for you, inside your rules. Transaction: ${res.txUrl}${res.warning ? ` Note: ${res.warning}` : ""}`;
    });

  return (
    <div id="agent-key" className="space-y-2">
      <SectionTitle>Agent access</SectionTitle>
      {vault.agent ? (
        confirmRevoke ? (
          <div role="alertdialog" aria-label="Confirm removing the agent's access" className="border-refuse/50 bg-refuse/10 space-y-2 rounded-md border px-3 py-2">
            <p className="text-sm font-semibold">Please confirm</p>
            <p className="text-sm">
              Remove the agent&apos;s access? The wallet contract will refuse every purchase from the agent ({vault.agent.accountId ?? short(vault.agent.address)})
              until you give it access again. Your money stays in the wallet and you can still take it out. This is one Hedera transaction from your account; the
              network fee is {FEES.setting}. If you only want a break, use Pause instead.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" disabled={action.busy} onClick={revoke}>
                {action.busy ? "Sending to Hedera…" : "Yes, remove access"}
              </Button>
              <Button variant="ghost" disabled={action.busy} onClick={() => setConfirmRevoke(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-muted-foreground text-xs">The agent can buy only while it has access. Removing it is the strongest stop.</p>
            <Button variant="outline" disabled={action.busy} onClick={() => setConfirmRevoke(true)}>
              Remove the agent&apos;s access
            </Button>
          </>
        )
      ) : (
        <p className="text-sm">The agent has no access, so it cannot buy anything. Give its account access again below to let it trade.</p>
      )}

      <details className="pt-1">
        <summary className="inline-flex min-h-10 items-center text-sm underline decoration-dotted underline-offset-4">
          {vault.agent ? "Give access to a different account" : "Give the agent access again"}
        </summary>
        <div className="mt-2 space-y-1.5">
          <Label htmlFor="newAgent">Agent account</Label>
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
            <div role="alertdialog" aria-label="Confirm giving access" className="border-ask/50 bg-ask/10 space-y-2 rounded-md border px-3 py-2">
              <p className="text-sm font-semibold">Please confirm</p>
              <p className="text-sm">
                Give {next.trim()} access? Only that account will be able to buy with this wallet, inside your rules. This is one Hedera transaction from your
                account; the network fee is {FEES.setting}.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={action.busy} onClick={setAgent}>
                  {action.busy ? "Sending to Hedera…" : "Yes, give access"}
                </Button>
                <Button variant="ghost" disabled={action.busy} onClick={() => setConfirmSet(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="secondary" disabled={action.busy || next.trim().length === 0} onClick={() => setConfirmSet(true)}>
              Give access to…
            </Button>
          )}
          <p className="text-muted-foreground text-xs">
            Alter&apos;s agent runs as the account in AGENT_ACCOUNT_ID. Any other account stops Alter&apos;s agent from trading until you give that one access back.
          </p>
        </div>
      </details>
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
        <p className="text-muted-foreground text-xs">Money in the wallet</p>
        <p className="text-3xl font-semibold tabular-nums">
          {fmt(vault.balanceHbar)} <span className="text-muted-foreground text-base font-normal">HBAR</span>
        </p>
        {vault.tokens.map((t) => (
          <p key={t.tokenId} className="text-sm tabular-nums">
            + {fmt(t.amount)} {t.symbol} <span className="text-muted-foreground text-xs">bought so far</span>
          </p>
        ))}
      </div>

      <div className="space-y-1">
        <Row label="Agent">
          {vault.paused ? <span className="text-ask font-medium">Paused</span> : vault.agent ? <span>Active</span> : <span className="text-refuse font-medium">No access</span>}
        </Row>
        <Row label="Most per trade">
          <span className="tabular-nums">{fmt(vault.perTradeLimit)} HBAR</span>
        </Row>
        <Row label="Daily spending limit">
          <span className="tabular-nums">{fmt(vault.dailyCap)} HBAR</span>
        </Row>
        <Row label="Spent today">
          <span className="tabular-nums">
            {fmt(vault.spentToday)} HBAR ({fmt(vault.remainingToday)} HBAR left)
          </span>
        </Row>
      </div>
      <div
        className="bg-secondary h-2 overflow-hidden rounded-full"
        role="meter"
        aria-label="Share of today's spending limit used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(usedPct)}
      >
        <div className={`h-full ${usedPct >= 100 ? "bg-refuse" : usedPct >= 80 ? "bg-ask" : "bg-allow"}`} style={{ width: `${usedPct}%` }} />
      </div>
      <Row label="Tokens it may buy">
        {vault.allowlist.length === 0 ? "none yet: it can buy nothing" : vault.allowlist.map((t) => t.symbol).join(", ")}
      </Row>
      <details className="text-xs">
        <summary className="text-muted-foreground inline-flex min-h-8 items-center underline decoration-dotted underline-offset-4">Technical details</summary>
        <div className="mt-2 space-y-1">
          <Row label={<Term meaning="The wallet is a smart contract on Hedera that you own. This is its ID; the link opens it on HashScan.">Wallet contract</Term>}>
            <ExtLink href={vault.url}>{vault.vaultId}</ExtLink>
            <span className="text-muted-foreground block font-mono text-xs" title={vault.address}>
              {short(vault.address)}
            </span>
          </Row>
          <Row label={<Term meaning={ACCOUNT}>Owner (you)</Term>}>
            <PartyLine party={vault.owner} />
          </Row>
          <Row label={<Term meaning={ACCOUNT}>Agent account</Term>}>
            {vault.agent ? (
              <>
                <PartyLine party={vault.agent} />
                {!vault.agent.isWorkerAgent && <span className="text-ask block text-xs">Not Alter&apos;s agent account: Alter&apos;s agent cannot trade.</span>}
              </>
            ) : (
              <span className="text-refuse font-medium">None (access removed)</span>
            )}
          </Row>
          {vault.allowlist.length > 0 && <Row label="Token IDs">{vault.allowlist.map((t) => `${t.symbol} ${t.tokenId}`).join(", ")}</Row>}
          <p className="text-muted-foreground pt-1">
            Read from the contract through Hedera&apos;s public records. The daily count starts again at 00:00 UTC. The contract itself checks pause, the token
            list, the per-trade limit and the daily limit on every purchase; it limits how much the agent can spend, not whether a trade is a good one.
          </p>
        </div>
      </details>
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
      return kind === "deposit" ? `Done: added ${n} HBAR to the wallet.` : `Done: ${n} HBAR went back to your account.`;
    });

  // The rules form stays folded away until the owner opens it, or until it is found that no rules are saved yet.
  const [editOpen, setEditOpen] = useState(false);
  const noCharter = !!s && !s.charter;
  useEffect(() => {
    if (noCharter) setEditOpen(true);
  }, [noCharter]);
  const charter = s?.charter ?? null;
  const symbolOf = (tokenId: string) => wallet?.tokens.find((t) => t.tokenId === tokenId)?.symbol;
  const n = Number(amount);

  return (
    <Card id="wallet">
      <CardHeader>
        <CardTitle className="text-lg">Wallet</CardTitle>
        <CardDescription>
          The agent&apos;s money, in a wallet you own. The agent can only buy with it inside your rules. Only you can take money out, and you can pause the agent or
          remove its access at any time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!s && !status.error && <Loading>Loading your wallet…</Loading>}
        {s && !wallet && !s.chainError && (
          <Empty title="No wallet is set up yet">
            Whoever runs Alter can create one with <code>pnpm --filter @alter/scripts deploy-wallet</code>, then restart it.
          </Empty>
        )}

        <ErrorNote>{vaultPoll.error ? `Could not read the wallet from Hedera: ${vaultPoll.error}` : null}</ErrorNote>
        {wallet && !vault && !vaultPoll.error && <Loading>Reading your wallet from Hedera…</Loading>}
        {vault && (
          <>
            <SmartWallet vault={vault} />
            <div id="move-funds" className="space-y-2">
              <SectionTitle>Add or take out money</SectionTitle>
              <Label htmlFor="amount">Amount (HBAR)</Label>
              <Input id="amount" inputMode="decimal" placeholder="5" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <ConfirmButton
                  variant="secondary"
                  busy={action.busy}
                  disabled={!(n > 0)}
                  label="Add money"
                  confirmLabel={`Yes, add ${amount || "0"} HBAR`}
                  question={`Add ${amount} HBAR to the wallet? It moves from your own account into the agent's wallet, where the agent can spend it inside your rules. The network fee is ${FEES.setting}.`}
                  onConfirm={() => move("deposit")}
                />
                <ConfirmButton
                  variant="outline"
                  busy={action.busy}
                  disabled={!(n > 0)}
                  label="Take money out"
                  confirmLabel={`Yes, take out ${amount || "0"} HBAR`}
                  question={`Take ${amount} HBAR out? It goes back to your own account, never anywhere else. The network fee is ${FEES.setting}.`}
                  onConfirm={() => move("withdraw")}
                />
              </div>
              <ErrorNote>{action.error}</ErrorNote>
              <OkNote>{action.note}</OkNote>
              <p className="text-muted-foreground text-xs">
                <Term meaning="The currency of the Hedera network. On testnet it has no real value.">HBAR</Term> is the currency every amount in Alter uses. Money
                taken out always goes to your own account, even while the agent is paused.
              </p>
            </div>
            <AgentKeyControls vault={vault} onDone={refreshAll} />
          </>
        )}

        <hr />
        <div id="limits" className="space-y-2">
          <SectionTitle>Your rules</SectionTitle>
          {charter ? (
            <>
              <div className="space-y-1">
                <Row label="Most per trade">
                  <span className="tabular-nums">{fmt(charter.maxTradeAmount)} HBAR</span>
                </Row>
                <Row label="Daily spending limit">
                  <span className="tabular-nums">{fmt(charter.dailyCapAmount)} HBAR</span>
                </Row>
                <Row label={<Term meaning="How far the price may move between the agent's check and the trade. Above this, the agent does not buy.">Max slippage</Term>}>
                  <span className="tabular-nums">{fmt(charter.maxSlippageBps / 100, 2)}%</span>
                </Row>
                {charter.bannedTokens.length > 0 && (
                  <Row label="Never buy">{charter.bannedTokens.map((id) => (symbolOf(id) ? `${symbolOf(id)} (${id})` : id)).join(", ")}</Row>
                )}
              </div>
              <p className="text-muted-foreground text-xs">Above the per-trade amount, the agent must ask you first.</p>
            </>
          ) : (
            s && <Empty title="No rules yet">The agent does nothing until you set them below.</Empty>
          )}
          <details id="edit-rules" open={editOpen} onToggle={(e) => setEditOpen(e.currentTarget.open)}>
            <summary className="inline-flex min-h-10 items-center text-sm font-medium underline decoration-dotted underline-offset-4 hover:decoration-solid">
              Change your rules
            </summary>
            <div className="mt-3">
              <CharterSection status={status} />
            </div>
          </details>
        </div>
        <hr />

        {s && (
          <details className="space-y-1.5">
            <summary className="inline-flex min-h-10 items-center text-sm underline decoration-dotted underline-offset-4">Accounts on Hedera {s.network}</summary>
            <div className="mt-2 space-y-1.5">
              {s.agent && (
                <Row label={<Term meaning="The account the agent trades from. It pays the small network fees for the agent's trades.">Agent account</Term>}>
                  <ExtLink href={s.agent.url}>{s.agent.accountId}</ExtLink>
                  <span className="text-muted-foreground block text-xs">{fmt(s.agent.balanceHbar, 2)} HBAR for network fees</span>
                </Row>
              )}
              {s.owner && (
                <Row label={<Term meaning={ACCOUNT}>Your account</Term>}>
                  <ExtLink href={s.owner.url}>{s.owner.accountId}</ExtLink>
                </Row>
              )}
              {s.topic && (
                <Row label={<Term meaning="Hedera Consensus Service: a public, timestamped log of every decision the agent made">Public decision log</Term>}>
                  <ExtLink href={s.topic.url}>{s.topic.topicId}</ExtLink>
                </Row>
              )}
            </div>
          </details>
        )}

        {s?.ownerKeyInBackend && (
          <p className="text-muted-foreground border-t pt-3 text-xs">
            Demo shortcut: your actions on this page are signed with a {s.network} owner key held by Alter&apos;s server. In a real product you would sign them in
            your own wallet app.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
