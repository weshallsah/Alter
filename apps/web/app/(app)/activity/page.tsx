import type { Metadata } from "next";
import { ActivityPlace } from "@/components/activity/activity-place";
import { Place } from "@/components/place";
import "./activity.css";

export const metadata: Metadata = { title: "Activity · Alter" };

export default function ActivityPage() {
  return (
    <Place title="Activity">
      <ActivityPlace />
    </Place>
  );
}
