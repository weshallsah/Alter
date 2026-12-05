import type { Metadata } from "next";
import { Place } from "@/components/place";
import { ApprovalsInbox } from "./approvals-inbox";

export const metadata: Metadata = { title: "Approvals · Alter" };

export default function ApprovalsPage() {
  return (
    <Place title="Approvals">
      <ApprovalsInbox />
    </Place>
  );
}
