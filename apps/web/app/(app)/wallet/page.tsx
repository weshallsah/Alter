import { redirect } from "next/navigation";

// The Dashboard took over the Wallet place.
export default function WalletPage() {
  redirect("/dashboard");
}
