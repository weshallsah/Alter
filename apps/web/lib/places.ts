export interface PlaceDef {
  href: string;
  label: string;
  /** Only shown as a tab with Advanced on. */
  advanced?: boolean;
}

/** The pill tabs, left to right. */
export const PLACES: PlaceDef[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/habits", label: "Habits" },
  { href: "/agent", label: "Agent", advanced: true },
  { href: "/approvals", label: "Approvals" },
  { href: "/chat", label: "Chat" },
  { href: "/charter", label: "Charter" },
];

/** Every place the search menu can jump to, tabs first. */
export const ALL_PLACES: PlaceDef[] = [...PLACES, { href: "/activity", label: "Activity" }];

export function placeIndex(pathname: string): number {
  return ALL_PLACES.findIndex((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
}
