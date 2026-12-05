import type { Metadata } from "next";
import { Place, PlaceState } from "@/components/place";

export const metadata: Metadata = { title: "Log · Alter" };

export default function LogPage() {
  return (
    <Place title="Log" lede="Every decision the agent makes, written to the Hedera Consensus Service.">
      <PlaceState
        art="tablet"
        artWidth={260}
        title="No decisions yet."
        hint="Allowed, asked and refused calls appear here, newest first, each with a link to its message."
      />
    </Place>
  );
}
