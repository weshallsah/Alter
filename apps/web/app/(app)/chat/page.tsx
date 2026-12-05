import type { Metadata } from "next";
import { Place } from "@/components/place";
import { ChatPlace } from "./chat-place";

export const metadata: Metadata = { title: "Chat · Alter" };

export default function ChatPage() {
  return (
    <Place title="Chat">
      <ChatPlace />
    </Place>
  );
}
