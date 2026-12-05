import type { Metadata } from "next";
import { Place, PlaceState } from "@/components/place";

export const metadata: Metadata = { title: "Charter · Alter" };

export default function CharterPage() {
  return (
    <Place title="Charter" lede="The limits the agent trades inside, signed by you.">
      <PlaceState
        art="scale"
        artWidth={200}
        title="Your charter is written when you arm your first habit."
        hint="Per-trade limit, daily cap, allowed tokens and slippage. Every change is a call your wallet signs."
      />
    </Place>
  );
}
