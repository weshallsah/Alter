import type { Metadata } from "next";
import { Place, PlaceState } from "@/components/place";

export const metadata: Metadata = { title: "Wallet · Alter" };

export default function WalletPage() {
  return (
    <Place title="Wallet" lede="Your vault, what is in it, and the key the agent trades with.">
      <PlaceState
        art="pouch"
        artWidth={170}
        title="Your vault appears when you arm your first habit."
        hint="It is yours: Alter holds a key you can revoke at any time."
      />
    </Place>
  );
}
