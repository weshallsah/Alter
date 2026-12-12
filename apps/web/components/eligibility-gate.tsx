"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { confirmEligibility, isEligibilityConfirmed } from "@/lib/eligibility";

/** Shows the eligibility confirmation instead of the app until both boxes are ticked. Nothing behind it renders. */
export function EligibilityGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "needed" | "ok">("checking");
  useEffect(() => {
    setState(isEligibilityConfirmed() ? "ok" : "needed");
  }, []);
  if (state === "ok") return <>{children}</>;
  if (state === "checking") return null;
  return (
    <GateDialog
      onConfirm={() => {
        confirmEligibility();
        setState("ok");
      }}
    />
  );
}

function GateDialog({ onConfirm }: { onConfirm: () => void }) {
  const [adult, setAdult] = useState(false);
  const [region, setRegion] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("input,a,button")?.focus();
  }, []);

  // Keep Tab inside the dialog.
  function trap(e: KeyboardEvent) {
    if (e.key !== "Tab" || !root.current) return;
    const items = Array.from(
      root.current.querySelectorAll<HTMLElement>(
        "a[href],input,button:not([disabled])",
      ),
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby="eligibility-title"
      aria-describedby="eligibility-body"
      onKeyDown={trap}
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-white p-4 md:items-center"
    >
      <div className="w-full max-w-[520px] py-8">
        <h1
          id="eligibility-title"
          className="mb-4 text-[24px] leading-[30px] font-medium"
        >
          Before you continue
        </h1>
        <div
          id="eligibility-body"
          className="mb-6 flex flex-col gap-3 text-[14px] leading-[20px]"
        >
          <p>
            Alter is a Base Sepolia testnet app. The tAAPL, tNVDA and tTSLA
            tokens are labelled test tokens, not real stocks, and have no value.
          </p>
          <p>
            Real tokenized stocks are only for eligible people outside the U.S.
          </p>
          <p>
            Alter is not available to people in the United States or in
            sanctioned or restricted jurisdictions.
          </p>
          <p>Alter gives no investment advice.</p>
        </div>
        <label className="mb-3 flex items-start gap-3 text-[14px] leading-[20px]">
          <input
            type="checkbox"
            className="mt-[3px] size-4 shrink-0"
            checked={adult}
            onChange={(e) => setAdult(e.target.checked)}
          />
          <span>I am 18 or older</span>
        </label>
        <label className="mb-6 flex items-start gap-3 text-[14px] leading-[20px]">
          <input
            type="checkbox"
            className="mt-[3px] size-4 shrink-0"
            checked={region}
            onChange={(e) => setRegion(e.target.checked)}
          />
          <span>
            I am not located in the United States or a restricted jurisdiction,
            and I will not use Alter to trade tokenized stocks if I am
          </span>
        </label>
        <div className="flex items-center gap-4">
          <Button disabled={!adult || !region} onClick={onConfirm}>
            Continue
          </Button>
          <a
            href="https://www.base.org"
            rel="noopener noreferrer"
            className="text-[14px] text-sub underline"
          >
            Leave
          </a>
        </div>
      </div>
    </div>
  );
}
