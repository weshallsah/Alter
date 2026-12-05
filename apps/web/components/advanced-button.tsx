"use client";

import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { useToast } from "@/components/toast";

export function AdvancedButton() {
  const on = useAdvanced();
  const toast = useToast();
  function toggle() {
    setAdvanced(!on);
    toast({ title: on ? "Simple view" : "Advanced view: exact calls, checks and IDs" });
  }
  return (
    <button
      type="button"
      className="icon-btn aria-pressed:bg-accent aria-pressed:text-on-accent"
      onClick={toggle}
      aria-pressed={on}
      aria-label="Advanced view"
      title={on ? "Advanced view is on" : "Advanced view"}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
        <circle cx="15" cy="7" r="2.2" />
        <circle cx="9" cy="17" r="2.2" />
      </svg>
    </button>
  );
}
