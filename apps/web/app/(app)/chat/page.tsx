import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/dashboard";
import { Place } from "@/components/place";
import { OpenChat } from "./chat-dock";

export const metadata: Metadata = { title: "Dashboard · Alter" };

/** Chat is a popover now: an old /chat link shows the Dashboard with the chat open. */
export default function ChatPage() {
  return (
    <Place title="Dashboard">
      <Dashboard />
      <OpenChat />
    </Place>
  );
}
