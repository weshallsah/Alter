"use client";

import { useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/number-field";
import { SignTray } from "@/components/sign-tray";
import { TrayTrigger, useTray } from "@/components/tray";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import type { AgentPlan, Call, Status, VaultView } from "@/lib/types";
import { depositCall, hbarText, parseHbar, withdrawCall, ZERO_ADDRESS } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";

// Moved from the Wallet place: the same calls, the same SignTray flows, new triggers.

async function afterSign() {
  await api("/wallet/refresh", "POST");
}

export function DepositTray({ view }: { view: VaultView }) {
  const tray = useTray();
  const vault = useVaultState();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const amount = useRef("");
  // State as well as the ref: the done text must re-render the tray with the amount.
  const [shown, setShown] = useState("");

  return (
    <>
      <TrayTrigger tray={tray} className="pill w-full text-on-primary" surfaceClassName="bg-primary group-hover:bg-primary-hi" radius={28}>
        Deposit
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{
          title: "Deposit",
          content: (
            <NumberField
              label="Amount to deposit"
              unit="HBAR"
              value={text}
              invalid={Boolean(error)}
              onChange={(v) => {
                setText(v);
                setError(null);
              }}
            />
          ),
          next: () => {
            const p = parseHbar(text);
            if ("error" in p) return setError(p.error), p.error;
            amount.current = p.hbar;
            setShown(p.hbar);
            return null;
          },
        }}
        formError={error}
        reviewTitle="Review deposit"
        illustration="deposit"
        plan={async () => [depositCall(view.vaultId, amount.current)]}
        commit={async () => {
          await afterSign();
          await vault.refresh();
          setText("");
        }}
        done={{ title: "Deposited", text: `${shown} HBAR is in your vault.`, toast: `Deposited ${shown} HBAR into your vault.` }}
      />
    </>
  );
}

export function WithdrawTray({ view }: { view: VaultView }) {
  const tray = useTray();
  const vault = useVaultState();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const amount = useRef("");
  // State as well as the ref: the done text must re-render the tray with the amount.
  const [shown, setShown] = useState("");
  // Taking out everything leaves the agent nothing to trade with: confirm it like a danger.
  const [all, setAll] = useState(false);
  const empty = view.balanceHbar <= 0;

  return (
    <>
      <TrayTrigger
        tray={tray}
        className={cx("pill w-full text-ink", empty && "opacity-50")}
        surfaceClassName="bg-tile-hi group-hover:bg-line"
        radius={28}
        disabled={empty}
        title={empty ? "The vault is empty" : undefined}
      >
        Withdraw
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{
          title: "Withdraw",
          content: (
            <div>
              <NumberField
                label="Amount to withdraw"
                unit="HBAR"
                value={text}
                invalid={Boolean(error)}
                onChange={(v) => {
                  setText(v);
                  setError(null);
                }}
                hint={`The vault holds ${hbarText(view.balanceHbar)} HBAR.`}
              />
              <button
                type="button"
                className="more mt-2 rounded px-1 text-[15px]"
                onClick={() => {
                  setText(hbarText(view.balanceHbar));
                  setError(null);
                }}
              >
                Withdraw all <span aria-hidden="true">›</span>
              </button>
            </div>
          ),
          next: () => {
            const p = parseHbar(text);
            if ("error" in p) return setError(p.error), p.error;
            if (p.value > view.balanceHbar) {
              const words = `The vault holds ${hbarText(view.balanceHbar)} HBAR.`;
              return setError(words), words;
            }
            amount.current = p.hbar;
            setShown(p.hbar);
            setAll(p.value >= view.balanceHbar);
            return null;
          },
        }}
        formError={error}
        danger={all}
        illustration="withdraw"
        reviewTitle={all ? "Withdraw everything" : "Review withdrawal"}
        reviewNote={
          all
            ? "This empties your vault, so Alter can't trade until you deposit again. The amount is in tinybar: 1 HBAR is 100,000,000."
            : "The amount is in tinybar: 1 HBAR is 100,000,000."
        }
        plan={async () => [withdrawCall(view.vaultId, amount.current)]}
        commit={async () => {
          await afterSign();
          await vault.refresh();
          setText("");
        }}
        done={{ title: "Withdrawn", text: `${shown} HBAR is back in your account.`, toast: `Withdrew ${shown} HBAR to your account.` }}
      />
    </>
  );
}

// Both agent trays stay mounted so a finished flow keeps its tray open after the agent changes.
export function RevokeTray({ agentSet }: { agentSet: boolean }) {
  const tray = useTray();
  const vault = useVaultState();
  return (
    <>
      {agentSet || tray.open ? (
        <TrayTrigger tray={tray} className="pill h-12 w-full px-6 text-[15px] text-refuse" surfaceClassName="bg-primary group-hover:bg-primary-hi" radius={24}>
          Revoke agent key
        </TrayTrigger>
      ) : null}
      <SignTray
        tray={tray}
        reviewTitle="Revoke the agent"
        illustration="revoke-key"
        reviewNote="The agent can no longer trade from your vault. Funds and limits stay, and you can hand the key back later."
        plan={async () => (await api<AgentPlan>("/wallet/agent/revoke", "POST", { confirm: "revoke" })).calls}
        hold={{ label: "Hold to revoke", busyLabel: "Revoking", doneLabel: "Revoked", description: "Press and hold to take the agent's key away from your vault." }}
        commit={async (txIds) => {
          await api("/wallet/agent/confirm", "POST", { agent: ZERO_ADDRESS, txIds });
          await vault.refresh();
        }}
        done={{ title: "Agent revoked", text: "Nothing can trade from your vault now.", toast: "Agent revoked. Nothing can trade from your vault." }}
      />
    </>
  );
}

export function RestoreAgentTray({ agentSet }: { agentSet: boolean }) {
  const tray = useTray();
  const vault = useVaultState();
  const target = useRef<string | null>(null);
  return (
    <>
      {!agentSet || tray.open ? (
        <TrayTrigger tray={tray} className="pill h-12 w-full px-6 text-[15px] text-on-primary" surfaceClassName="bg-primary group-hover:bg-primary-hi" radius={24}>
          Hand the key back to Alter
        </TrayTrigger>
      ) : null}
      <SignTray
        tray={tray}
        reviewTitle="Hand the key back"
        illustration="revoke-key"
        plan={async (): Promise<Call[]> => {
          const status = await api<Status>("/status");
          if (!status.agent) throw new Error("This server has no agent account set up.");
          const plan = await api<AgentPlan>("/wallet/agent", "POST", { agent: status.agent.accountId, confirm: true });
          target.current = plan.agent?.address ?? null;
          return plan.calls;
        }}
        commit={async (txIds) => {
          await api("/wallet/agent/confirm", "POST", { agent: target.current, txIds });
          await vault.refresh();
        }}
        done={{ title: "Agent restored", text: "Alter's agent holds the key again.", toast: "Alter's agent can trade from your vault again." }}
      />
    </>
  );
}

interface UpgradeResponse {
  vault: { contractId: string; movingFrom?: { contractId: string } };
  calls: Call[];
  /** Tokens your account can't take, so they stay in the old vault. */
  left: { tokenId: string; symbol: string; amount: string }[];
}

/**
 * Replaces a vault made before selling existed. Alter deploys a new vault that can sell (and pays for it), then you
 * sign the moves: allow your tokens in it, and take your HBAR and tokens out of the old vault into the new one.
 * The Dashboard learns about the new vault only once the tray closes: refreshing it sooner would reload the vault
 * tile this tray lives in, and close it mid-move.
 */
export function UpgradeTray({ moving }: { moving: boolean }) {
  const tray = useTray();
  const vault = useVaultState();
  const wallet = useWallet();
  const [left, setLeft] = useState<UpgradeResponse["left"]>([]);
  const [signOn, setSignOn] = useState<string[]>([]);
  const started = useRef(false);

  useEffect(() => {
    if (tray.open || !started.current) return;
    started.current = false;
    void (async () => {
      await wallet.refresh();
      await api("/wallet/refresh", "POST").catch(() => {});
      await vault.refresh();
    })();
  }, [tray.open, wallet, vault]);

  return (
    <>
      <TrayTrigger tray={tray} className="pill h-12 w-full px-6 text-[15px] text-on-primary" surfaceClassName="bg-primary group-hover:bg-primary-hi" radius={24}>
        {moving ? "Finish moving to your new vault" : "Upgrade your vault to sell"}
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{
          title: moving ? "Finish the move" : "Upgrade your vault",
          label: moving ? "Review" : "Make the new vault",
          content: (
            <div className="flex flex-col gap-3 text-[15px] leading-[1.45] text-[var(--tx-sub)]">
              <p>Your vault was made before selling existed, so it can only buy. A vault can't be changed once it's made, so Alter makes you a new one that can buy and sell, with the same limits.</p>
              <p>Alter pays to make it. Then you sign each move: your tokens are allowed in the new vault, and your HBAR and tokens go from the old vault into it.</p>
              <p>Your cards wait until you're done, then trade from the new vault.</p>
            </div>
          ),
          next: () => null,
        }}
        reviewTitle="Move into your new vault"
        illustration="deposit"
        reviewNote={
          left.length
            ? `Your account can't hold ${left.map((t) => `${t.amount} ${t.symbol}`).join(", ")} yet, so ${left.length === 1 ? "it stays" : "they stay"} in the old vault. Associate the token with your account in your wallet, and you can withdraw it later.`
            : "Each step is one signature in your wallet. Anything taken out of the old vault passes through your account on its way in."
        }
        emptyNote="Your new vault is ready. The old one was empty, so there was nothing to move."
        signOn={signOn}
        plan={async () => {
          const r = await api<UpgradeResponse>("/vault/upgrade", "POST");
          started.current = true;
          setLeft(r.left ?? []);
          // The calls target the new vault and, until the move is done, the old one.
          setSignOn([r.vault.contractId, ...(r.vault.movingFrom ? [r.vault.movingFrom.contractId] : [])]);
          if (r.calls.length === 0) await api("/vault/upgrade/done", "POST");
          return r.calls;
        }}
        commit={async () => {
          await api("/vault/upgrade/done", "POST");
        }}
        done={{ title: "Moved", text: "Your new vault can buy and sell. Your cards trade from it now.", toast: "Moved into your new vault. It can sell." }}
      />
    </>
  );
}
