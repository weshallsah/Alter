"use client";

import { useSyncExternalStore } from "react";

const THEME_COLOR = { light: "#fbfaf6", dark: "#24412e" };
const listeners = new Set<() => void>();

function apply(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.dataset.theme = "dark";
  else delete root.dataset.theme;
  try {
    localStorage.setItem("theme", dark ? "dark" : "light");
  } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? THEME_COLOR.dark : THEME_COLOR.light);
  listeners.forEach((l) => l());
}

/** Switch light and dark with the 0.25s crossfade; reduced motion swaps at once. */
export function setDark(dark: boolean) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return apply(dark);
  if (document.startViewTransition) {
    document.startViewTransition(() => apply(dark));
    return;
  }
  const root = document.documentElement;
  root.classList.add("theme-fade");
  apply(dark);
  setTimeout(() => root.classList.remove("theme-fade"), 300);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDark() {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === "dark", () => false);
}
