import type { Metadata } from "next";
import { Suspense } from "react";
import { HabitsPlace } from "@/components/habits/habits-place";
import { Place } from "@/components/place";

export const metadata: Metadata = { title: "Habits · Alter" };

export default function HabitsPage() {
  return (
    <Place title="Habits">
      <Suspense>
        <HabitsPlace />
      </Suspense>
    </Place>
  );
}
