export interface PlaceDef {
  href: string;
  label: string;
  /** Only shown as a tab with Advanced on. */
  advanced?: boolean;
}

/** The pill tabs, left to right. Chat is not a place: it is the popover every signed-in page can open. */
export const PLACES: PlaceDef[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/habits", label: "Habits" },
  { href: "/agent", label: "Agent", advanced: true },
  { href: "/approvals", label: "Approvals" },
  { href: "/charter", label: "Charter" },
];

/** Every place the search menu can jump to, tabs first; /chat opens the Dashboard with the chat open. */
export const ALL_PLACES: PlaceDef[] = [...PLACES, { href: "/activity", label: "Activity" }, { href: "/chat", label: "Chat" }];

export function placeIndex(pathname: string): number {
  // Old chat links land on the Dashboard with the popover open.
  const path = pathname === "/chat" ? "/dashboard" : pathname;
  return ALL_PLACES.findIndex((p) => path === p.href || path.startsWith(`${p.href}/`));
}
