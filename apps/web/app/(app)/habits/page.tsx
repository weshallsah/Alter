import type { Metadata } from "next";
import { Place, PlaceState } from "@/components/place";

export const metadata: Metadata = { title: "Habits · Alter" };

export default function HabitsPage() {
  return (
    <Place title="Habits" lede="What Alter learned from your trades, as cards you can arm.">
      <PlaceState
        art="ledger"
        artWidth={240}
        title="No history read yet."
        hint="Connect a wallet and Alter reads its SaucerSwap trades to find the habits in them."
      />
    </Place>
  );
}
