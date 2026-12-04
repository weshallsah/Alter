"use client";

import { useState } from "react";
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

  const spentPct = wallet && wallet.dailyCap > 0 ? Math.min(100, (wallet.spentToday / wallet.dailyCap) * 100) : 0;

  return (
    <Card id="wallet">
      <CardHeader>
        <CardTitle>Wallet</CardTitle>
        <CardDescription>The contract that holds the funds. The agent can only trade through it.</CardDescription>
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
              <div className="flex gap-2">
                <Button disabled={action.busy} onClick={() => move("deposit")}>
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
                <span className="text-muted-foreground"> · {fmt(s.agent.balanceHbar, 2)} HBAR for fees</span>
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
