"use client";

import { useEffect, useState } from "react";

const THEME_COLOR = { light: "#fbfaf6", dark: "#24412e" };

function applyTheme(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.dataset.theme = "dark";
  else delete root.dataset.theme;
  try {
    localStorage.setItem("theme", dark ? "dark" : "light");
  } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? THEME_COLOR.dark : THEME_COLOR.light);
}

export function ThemeButton() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return applyTheme(next);
    if (document.startViewTransition) {
      document.startViewTransition(() => applyTheme(next));
      return;
    }
    const root = document.documentElement;
    root.classList.add("theme-fade");
    applyTheme(next);
    setTimeout(() => root.classList.remove("theme-fade"), 300);
  }

  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
      {/* Both icons render; the theme attribute picks one, so the first paint is right before hydration. */}
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="dark:hidden">
        <path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1Z" />
      </svg>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="hidden dark:block">
        <circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </svg>
    </button>
  );
}
