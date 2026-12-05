import type { Metadata } from "next";
import { AgentConsole } from "@/components/agent-console/console";
import { Place } from "@/components/place";

export const metadata: Metadata = { title: "Agent · Alter" };

export default function AgentPage() {
  return (
    <Place title="Agent console">
      <AgentConsole />
    </Place>
  );
}
