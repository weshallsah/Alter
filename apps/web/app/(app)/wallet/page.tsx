import type { Metadata } from "next";
import { Place } from "@/components/place";
import { WalletPlace } from "./wallet-place";

export const metadata: Metadata = { title: "Wallet · Alter" };

export default function WalletPage() {
  return (
    <Place title="Wallet">
      <WalletPlace />
    </Place>
  );
}
