import type { Metadata } from "next";
import { DecisionLog } from "@/components/log/decision-log";
import { Place } from "@/components/place";

export const metadata: Metadata = { title: "Log · Alter" };

export default function LogPage() {
  return (
    <Place title="Log">
      <DecisionLog />
    </Place>
  );
}
