import type { ArtName } from "@/components/art";

export interface PlaceDef {
  href: string;
  label: string;
  part: ArtName;
  /** What the drawing shows, for screen readers. */
  alt: string;
}

/** Top to bottom, in the order the parts stack in the landing drawing. */
export const PLACES: PlaceDef[] = [
  { href: "/wallet", label: "Wallet", part: "wallet", alt: "Wallet" },
  { href: "/habits", label: "Habits", part: "book", alt: "Rule book with a padlock" },
  { href: "/chat", label: "Chat", part: "telephone", alt: "Candlestick telephone" },
  { href: "/approvals", label: "Approvals", part: "envelope", alt: "Sealed envelope with a clock" },
  { href: "/activity", label: "Activity", part: "seismograph", alt: "Seismograph drawing a trace" },
  { href: "/charter", label: "Charter", part: "pool", alt: "Swap pool basin" },
];

export function placeIndex(pathname: string): number {
  return PLACES.findIndex((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
}
