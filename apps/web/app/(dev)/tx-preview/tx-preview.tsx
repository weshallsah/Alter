"use client";

import { Wallet as WalletIcon } from "@phosphor-icons/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HoldButton } from "@/components/hold-button";
import { useToast } from "@/components/toast";
import { Tray, useTray, type TrayStep } from "@/components/tray";
import { TxError, TxReview, TxSending, TxSuccess, TxWaiting } from "@/components/tx";
import { Button } from "@/components/ui/button";
import { depositCall, withdrawCall } from "@/lib/vault-calls";

const STATES = ["review", "waiting", "sending", "success", "error"] as const;
type State = (typeof STATES)[number];

const VAULT = "0x0000000000000000000000000000000000001b59";
const calls = [depositCall(VAULT, "2")];
const two = [withdrawCall(VAULT, "1.5"), depositCall(VAULT, "2")];
const TX = "0x000000000000002a000000006933018000000000075bcd150000000000000000";

export function TxPreview() {
  const params = useSearchParams();
  const initial = (STATES as readonly string[]).includes(params.get("state") ?? "") ? (params.get("state") as State) : "review";
  const [state, setState] = useState<State>(initial);
  const confetti = params.get("confetti") === "1";
  const many = params.get("calls") === "2";
  const tray = useTray();
  const toast = useToast();
  const show = tray.show;

  useEffect(() => {
    if (params.get("open") !== "0") show();
  }, [params, show]);

  const toasted = useRef(false);
  useEffect(() => {
    if (params.get("toast") !== "1" || toasted.current) return;
    toasted.current = true;
    toast({ title: "2 ETH deposited in your vault", view: { href: "https://sepolia.basescan.org" }, duration: 0 });
    toast({ title: "You declined in your wallet.", tone: "error", duration: 0 });
  }, [params, toast]);

  const list = many ? two : calls;
  const steps: Record<State, TrayStep> = {
    review: {
      key: "review",
      title: "Deposit",
      illustration: "deposit",
      content: <TxReview calls={list} payer="0x000000000000000000000000000000000000002a" />,
      primary: { label: many ? "Sign 2 calls" : "Sign", onClick: () => setState("waiting") },
    },
    waiting: { key: "waiting", title: "Deposit", content: <TxWaiting step={1} total={many ? 2 : 1} /> },
    sending: { key: "sending", title: "Deposit", content: <TxSending /> },
    success: {
      key: "success",
      title: "Deposited",
      content: <TxSuccess text="The ETH is in your vault." eth={2} txIds={[TX]} confetti={confetti} />,
      primary: { label: "Done", onClick: tray.close },
    },
    error: {
      key: "error",
      title: "Deposit",
      content: <TxError reason="The vault refused the call. Over your daily cap." txId={TX} />,
      primary: { label: "Try again", onClick: () => setState("review") },
    },
  };

  return (
    <main className="mx-auto flex max-w-[720px] flex-col gap-8 px-4 py-10 md:px-10">
      <div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">Transaction states</h1>
        <p className="mt-1 text-[15px] text-[var(--tx-sub)]">Dev only. A fake wallet walks each state; nothing is signed.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {STATES.map((s) => (
          <Button
            key={s}
            variant={s === state ? "primary" : "secondary"}
            onClick={() => {
              setState(s);
              show();
            }}
          >
            {s[0]!.toUpperCase() + s.slice(1)}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <HoldButton label="Hold to sign" busyLabel="Signing" doneLabel="Signed" description="Preview only." onComplete={() => new Promise((r) => setTimeout(r, 1200))} />
        <Button variant="secondary" size="lg">
          Decline
        </Button>
        <Button size="lg" loading icon={<WalletIcon weight="bold" />}>
          Signing
        </Button>
      </div>
      <Tray tray={tray} steps={STATES.map((s) => steps[s])} step={STATES.indexOf(state)} locked={state === "waiting" || state === "sending"} onBack={state === "error" ? () => setState("review") : undefined} />
    </main>
  );
}
