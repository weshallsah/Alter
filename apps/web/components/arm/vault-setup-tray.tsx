"use client";

import { shortAddress } from "@/lib/address";
import { Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { claimFirst, TxError, TxSending, TxSuccess, TxWaiting } from "@/components/tx";
import { api } from "@/lib/client";
import type { Vault } from "@/lib/types";
import { useVaultState } from "@/lib/vault-state";
import { basescanTx, useWallet } from "@/lib/wallet";
import { txIdOf } from "@/lib/wallet/errors";
import { depositCall, parseAmount, parseLimits } from "./model";
import { DeployContent, deployVault, ExplainContent, FundContent, limitsFor, LimitsContent, setupLimits, type Limits } from "./vault-steps";

type Key = "explain" | "limits" | "deploy" | "fund" | "done";
const FLOW: Key[] = ["explain", "limits", "deploy", "fund", "done"];

/**
 * A vault with no card yet: why a vault, its limits, the deploy, then a deposit, in one tray.
 * The same steps ArmTray runs before a first card; the pill opens it from a chat block.
 */
export function VaultSetupTray({
  amount,
  perTrade,
  daily,
  lead,
  label = "Set up vault",
  disabled,
  onDone,
  onOpenChange,
}: {
  amount: string;
  perTrade: number | null;
  daily: number | null;
  /** Why this needs a vault, in one sentence. */
  lead: string;
  label?: string;
  disabled?: boolean;
  onDone: (txIds: string[]) => void;
  /** The caller keeps this tray mounted while it is open, even once the vault exists. */
  onOpenChange?: (open: boolean) => void;
}) {
  const wallet = useWallet();
  const vaultState = useVaultState();
  const toast = useToast();
  const tray = useTray();
  const [key, setKey] = useState<Key>("explain");
  const [limits, setLimits] = useState<Limits>(() => (perTrade || daily ? setupLimits(perTrade, daily) : limitsFor(2)));
  const [vault, setVault] = useState<Vault | null>(null);
  const [fund, setFund] = useState(amount);
  const [fundTx, setFundTx] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedTx, setFailedTx] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const run = useRef(0);

  // Each opening starts where the vault stands: a vault deployed here goes straight to the deposit.
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setKey(vault ? "fund" : "explain");
      setFund(amount || limits.daily);
      setFundTx(null);
      setBusy(null);
      setError(null);
      setFailedTx(null);
    } else run.current++;
  }

  useEffect(() => onOpenChange?.(tray.open), [tray.open, onOpenChange]);

  const go = (k: Key) => {
    setError(null);
    setFailedTx(null);
    setKey(k);
  };

  async function task(label: string, fn: (alive: () => boolean) => Promise<void>) {
    const id = ++run.current;
    setBusy(label);
    setError(null);
    setFailedTx(null);
    try {
      await fn(() => id === run.current);
    } catch (err) {
      if (id === run.current) {
        setError(err instanceof Error ? err.message : "That did not work.");
        setFailedTx(txIdOf(err) ?? null);
      }
    } finally {
      if (id === run.current) setBusy(null);
    }
  }

  const deploy = () =>
    task("Deploying", async (alive) => {
      const made = await deployVault(wallet, limits);
      if (!alive()) return;
      setVault(made);
      setCelebrate(claimFirst(wallet.me?.accountId, "vault"));
      toast({ title: `Vault ${shortAddress(made.contractId)} deployed` });
      void wallet.refresh();
    });

  const signFund = () =>
    task("Signing", async (alive) => {
      const parsed = parseAmount(fund);
      if (!parsed.ok) throw new Error(parsed.error);
      if (!vault) throw new Error("Your vault is not ready yet.");
      const txId = await wallet.signCall(depositCall(vault.contractId, parsed.value), { vault: vault.contractId });
      if (!alive()) return;
      setFundTx(txId);
      toast({ title: `${parsed.value} ETH deposited in your vault`, view: { href: basescanTx(txId) } });
      setBusy("Confirming");
      await api("/wallet/refresh", "POST").catch(() => {});
      await vaultState.refresh().catch(() => {});
      if (!alive()) return;
      onDone([txId]);
      go("done");
    });

  const finish = () => {
    onDone(fundTx ? [fundTx] : []);
    go("done");
  };

  const parsedLimits = parseLimits(limits.perTrade, limits.daily);
  const deployed = Boolean(vault);
  const funded = fundTx ? Number(parseAmount(fund).ok ? fund : 0) || null : null;

  const steps: Record<Key, TrayStep> = {
    explain: {
      key: "explain",
      title: "Set up your vault",
      illustration: "no-vault",
      content: <ExplainContent lead={lead} />,
      primary: { label: "Continue", onClick: () => go("limits") },
    },
    limits: {
      key: "limits",
      title: "Set your limits",
      illustration: "charter",
      content: <LimitsContent limits={limits} setLimits={setLimits} note="Trades above the per-trade limit wait for your signature." />,
      primary: { label: "Deploy vault", onClick: () => (parsedLimits.ok ? (go("deploy"), deploy()) : setError(parsedLimits.error)) },
    },
    deploy: {
      key: `deploy-${deployed ? "done" : busy ? "busy" : error ? "error" : "idle"}`,
      title: deployed ? "Vault deployed" : "Deploying your vault",
      content: <DeployContent vault={vault} busy={Boolean(busy)} error={error} celebrate={celebrate} />,
      primary: busy ? { label: busy, loading: true } : deployed ? { label: "Continue", onClick: () => go("fund") } : { label: "Try again", onClick: deploy },
    },
    fund: {
      key: `fund-${busy ?? (error ? "error" : "review")}`,
      title: "Fund your vault",
      illustration: busy === null && !error ? "deposit" : undefined,
      content:
        busy === "Signing" ? (
          <TxWaiting step={1} total={1} />
        ) : busy === "Confirming" ? (
          <TxSending />
        ) : error ? (
          <TxError reason={error} txId={failedTx} />
        ) : (
          <FundContent fund={fund} setFund={setFund} vault={vault} payer={wallet.me?.accountId ?? null} fundTx={fundTx} onSkip={finish} />
        ),
      primary:
        busy === "Signing" || busy === "Confirming"
          ? undefined
          : { label: error ? "Try again" : "Sign deposit", onClick: signFund, disabled: !parseAmount(fund).ok, icon: <WalletIcon weight="bold" /> },
    },
    done: {
      key: "done",
      title: "Your vault is ready",
      content: (
        <TxSuccess
          illustration="vault-created"
          eth={funded}
          text={funded ? "The ETH is in your vault. Make a card and the agent trades it from here." : "Deposit any time. Make a card and the agent trades it from here."}
          txIds={fundTx ? [fundTx] : []}
        />
      ),
      primary: { label: "Done", onClick: tray.close },
    },
  };

  const step = FLOW.indexOf(key);
  return (
    <>
      <TrayTrigger
        tray={tray}
        radius={28}
        disabled={disabled}
        surfaceClassName={disabled ? "bg-tile-hi" : "bg-primary group-hover:bg-primary-hi"}
        className={disabled ? "pill w-full text-sub" : "pill w-full text-on-primary"}
      >
        <TextMorph>{label}</TextMorph>
      </TrayTrigger>
      <Tray
        tray={tray}
        steps={FLOW.map((k) => steps[k])}
        step={step}
        onBack={key === "done" || busy ? undefined : key === "fund" ? undefined : step > 0 && key !== "deploy" ? () => go(FLOW[step - 1]!) : undefined}
        locked={busy === "Confirming"}
        error={key === "limits" ? error : null}
      />
    </>
  );
}
