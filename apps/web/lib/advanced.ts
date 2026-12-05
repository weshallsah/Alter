"use client";

import { useSyncExternalStore } from "react";

const KEY = "alter.advanced";
const listeners = new Set<() => void>();

function read() {
  return document.documentElement.dataset.advanced === "on";
}

export function setAdvanced(on: boolean) {
  const root = document.documentElement;
  if (on) root.dataset.advanced = "on";
  else delete root.dataset.advanced;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {}
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Advanced view: raw calls, checks, IDs and the full monitor. Off by default. */
export function useAdvanced() {
  return useSyncExternalStore(subscribe, read, () => false);
}

