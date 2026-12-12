"use client";

import { useState, type ReactNode } from "react";
import { Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { sizeOf } from "@/lib/card-size";
import type { CardDraft } from "@/lib/types";
import { formOf, parseHabitForm, type HabitEditValues, type HabitForm as Form } from "./model";

export function EditTray({
  current,
  original,
  tokenSymbol,
  windowMin,
  onSave,
  label = "Edit",
  resetLabel = "Use the habit\u2019s numbers",
  ariaLabel,
  surfaceClassName = "bg-tile-hi group-hover:bg-line",
  className = "pill flex-1 text-ink",
}: {
  /** The numbers in use now (draft or the last saved edit). */
  current: CardDraft;
  original: CardDraft;
  tokenSymbol: string;
  windowMin: number;
  onSave: (edit: HabitEditValues | null) => void;
  label?: ReactNode;
  /** The link that puts `original` back: a habit's own numbers, or the card's numbers before this edit. */
  resetLabel?: string;
  ariaLabel?: string;
  surfaceClassName?: string;
  className?: string;
}) {
  const tray = useTray();
  const [form, setForm] = useState<Form>(() => formOf(current));
  const [touched, setTouched] = useState(false);

  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setForm(formOf(current));
      setTouched(false);
    }
  }

  const parsed = parseHabitForm(form);
  const set = (k: keyof Form) => (v: string) => {
    setTouched(true);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const canReset = JSON.stringify(formOf(original)) !== JSON.stringify(form);

  function save() {
    if (!parsed.ok) return setTouched(true);
    const e = parsed.edit;
    const same =
      e.priceChangePct === original.conditions.priceChangePct &&
      e.sizeAmount === sizeOf(original.action) &&
      e.minMinutesSinceLastTrade === original.conditions.minMinutesSinceLastTrade;
    onSave(same ? null : e);
    tray.close();
  }

  const steps: TrayStep[] = [
    {
      key: "edit",
      illustration: "charter",
      title: "Change numbers",
      content: (
        <form
          onSubmit={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
              e.preventDefault();
              save();
            }
          }}
          className="flex flex-col gap-2"
        >
          {form.side === "sell" ? (
            <>
              <NumberField label="Sell after a rise of" unit={`% in ${windowMin} min`} value={form.trigger} onChange={set("trigger")} name="trigger" />
              <NumberField label={`Share of your ${tokenSymbol} to sell`} unit="%" value={form.size} onChange={set("size")} name="size" />
            </>
          ) : (
            <>
              <NumberField label="Buy after a dip of" unit={`% in ${windowMin} min`} value={form.trigger} onChange={set("trigger")} name="trigger" />
              <NumberField label={`Spend on ${tokenSymbol}`} unit="ETH" value={form.size} onChange={set("size")} name="size" />
            </>
          )}
          <NumberField label="Then wait at least" unit="min" value={form.wait} onChange={set("wait")} name="wait" step="1" />
          <div className="flex h-[28px] items-center">
            {canReset ? (
              <button type="button" className="more rounded text-[14px]" onClick={() => setForm(formOf(original))}>
                {resetLabel}
              </button>
            ) : null}
          </div>
        </form>
      ),
      primary: { label: "Save", onClick: save, disabled: !parsed.ok },
    },
  ];

  return (
    <>
      <TrayTrigger tray={tray} surfaceClassName={surfaceClassName} className={className} radius={28} aria-label={ariaLabel}>
        {label}
      </TrayTrigger>
      <Tray tray={tray} steps={steps} step={0} error={touched && !parsed.ok ? parsed.error : null} />
    </>
  );
}

export function NumberField({
  label,
  unit,
  value,
  onChange,
  name,
  step = "any",
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  name: string;
  step?: string;
}) {
  return (
    <label className="flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
      <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">{label}</span>
      <input
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        type="number"
        step={step}
        min={0}
        className="w-0 min-w-0 flex-1 bg-transparent text-right text-[28px] font-medium tracking-[-0.02em] text-ink tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span className="flex-none text-[15px] text-grey">{unit}</span>
    </label>
  );
}
