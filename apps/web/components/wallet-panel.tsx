"use client";

import { useEffect, useState } from "react";
import { CharterSection } from "@/components/charter-section";
import { ErrorNote, ExtLink, OkNote, Row, SectionTitle } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api, fmt, useAction, type Poll } from "@/lib/client";
import type { Status } from "@/lib/types";

export function WalletPanel({ status }: { status: Poll<Status> }) {
  const s = status.data;
  const wallet = s?.wallet ?? null;
  const [amount, setAmount] = useState("");
  const action = useAction();

  const move = (kind: "deposit" | "withdraw") =>
    action.run(async () => {
      const n = Number(amount);
      if (!Number.isFinite(n) || n <= 0) throw new Error("Enter an amount of HBAR greater than 0.");
      await api(`/wallet/${kind}`, "POST", { amount: n });
      setAmount("");
      status.refresh();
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

  const spentPct = wallet && wallet.dailyCap > 0 ? Math.min(100, (wallet.spentToday / wallet.dailyCap) * 100) : 0;

  return (
    <Card id="wallet">
      <CardHeader>
        <CardTitle className="text-lg">Wallet</CardTitle>
        <CardDescription>The contract that holds the funds and enforces your limits. The agent can only trade through it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!s && !status.error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {s && !wallet && !s.chainError && (
          <p className="text-sm">
            No wallet is configured yet. Deploy one with <code>pnpm --filter @alter/scripts deploy-wallet</code>, then
            restart the API.
          </p>
        )}

        {wallet && (
          <>
            <div>
              <p className="text-muted-foreground text-xs">Balance</p>
              <p className="text-3xl font-semibold tabular-nums">
                {fmt(wallet.balanceHbar)} <span className="text-muted-foreground text-base font-normal">HBAR</span>
              </p>
              {wallet.tokens.map((t) => (
                <p key={t.tokenId} className="text-sm tabular-nums">
                  + {fmt(t.amount)} {t.symbol}
                  {t.valueHbar !== null && <span className="text-muted-foreground"> (about {fmt(t.valueHbar, 2)} HBAR)</span>}
                </p>
              ))}
            </div>

            <div className="space-y-1.5">
              <Row label="Agent spent today">
                <span className="tabular-nums">
                  {fmt(wallet.spentToday)} of {fmt(wallet.dailyCap)} HBAR
                </span>
              </Row>
              <div
                className="bg-secondary h-2 overflow-hidden rounded-full"
                role="progressbar"
                aria-label="Share of the daily cap used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(spentPct)}
              >
                <div className="bg-primary h-full" style={{ width: `${spentPct}%` }} />
              </div>
              <p className="text-muted-foreground text-xs">Counted by the contract. Resets at 00:00 UTC.</p>
            </div>

            <div className="space-y-2">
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
                <Button variant="secondary" disabled={action.busy} onClick={() => move("deposit")}>
                  Deposit
                </Button>
                <Button variant="outline" disabled={action.busy} onClick={() => move("withdraw")}>
                  Withdraw
                </Button>
              </div>
              {action.busy && <p className="text-muted-foreground text-sm">Waiting for Hedera…</p>}
              <ErrorNote>{action.error}</ErrorNote>
              <OkNote>{action.note}</OkNote>
              <p className="text-muted-foreground text-xs">
                Withdrawals always go to the owner account. The owner can withdraw at any time, also while paused.
              </p>
            </div>
          </>
        )}

        <hr />
        <div className="space-y-2">
          <SectionTitle>Your limits</SectionTitle>
          {charter ? (
            <>
              <div className="space-y-1">
                <Row label="Per trade">
                  <span className="tabular-nums">{fmt(wallet?.perTradeLimit ?? charter.maxTradeAmount)} HBAR</span>
                </Row>
                <Row label="Per day">
                  <span className="tabular-nums">{fmt(wallet?.dailyCap ?? charter.dailyCapAmount)} HBAR</span>
                </Row>
                <Row label="Max slippage">
                  <span className="tabular-nums">{fmt(charter.maxSlippageBps / 100, 2)}%</span>
                </Row>
                <Row label="Allowed tokens">
                  {charter.allowedTokens.length === 0
                    ? "none"
                    : charter.allowedTokens.map((id) => (symbolOf(id) ? `${symbolOf(id)} (${id})` : id)).join(", ")}
                </Row>
                {charter.bannedTokens.length > 0 && (
                  <Row label="Banned tokens">
                    {charter.bannedTokens.map((id) => (symbolOf(id) ? `${symbolOf(id)} (${id})` : id)).join(", ")}
                  </Row>
                )}
              </div>
              <p className="text-muted-foreground text-xs">
                Above the per-trade limit the agent must ask you. The token list, the per-trade limit, the daily cap and
                pause are enforced by the wallet contract; slippage is checked by the agent.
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
            <SectionTitle>On Hedera testnet</SectionTitle>
            {wallet && (
              <Row label="Wallet contract">
                <ExtLink href={wallet.url}>{wallet.contractId}</ExtLink>
              </Row>
            )}
            {s.agent && (
              <Row label="Agent account">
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
            Demo shortcut: owner actions on this page are signed with a testnet owner key held by the server. In a real
            product the owner would sign them in their own wallet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
