import type { Metadata } from "next";
import { Place } from "@/components/place";

export const metadata: Metadata = { title: "Agent · Alter" };

export default function AgentPage() {
  return (
    <Place title="Agent console">
      <div data-wide className="tile">
        <h2 className="serif-title text-ink">Agent console</h2>
        <p className="mt-2 text-[15px] text-sub">The live tick stream and per-tick trace land here.</p>
      </div>
    </Place>
  );
}
