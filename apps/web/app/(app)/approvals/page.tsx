import type { Metadata } from "next";
import { Place, PlaceState } from "@/components/place";

export const metadata: Metadata = { title: "Approvals · Alter" };

export default function ApprovalsPage() {
  return (
    <Place title="Approvals" lede="Trades over your limit wait here for your signature.">
      <PlaceState
        art="envelope-empty"
        artWidth={200}
        title="Nothing waiting for your signature."
        hint="When a trade is over your per-trade limit, it waits on Hedera until you sign or it expires."
      />
    </Place>
  );
}
