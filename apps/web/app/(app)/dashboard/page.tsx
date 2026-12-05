import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/dashboard";
import { Place } from "@/components/place";

export const metadata: Metadata = { title: "Dashboard · Alter" };

export default function DashboardPage() {
  return (
    <Place title="Dashboard">
      <Dashboard />
    </Place>
  );
}
