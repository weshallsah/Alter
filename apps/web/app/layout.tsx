import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ChatWidget } from "@/components/chat-widget";
import { Nav } from "@/components/nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Alter",
  description: "Control dashboard for a personal trading agent on Hedera",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">
        <Nav />
        <main className="mx-auto max-w-7xl px-4 pt-6 pb-28">{children}</main>
        <ChatWidget />
      </body>
    </html>
  );
}
