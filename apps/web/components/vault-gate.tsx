"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { PlaceState } from "@/components/place";
import type { ArtName } from "@/components/art";
import { useVaultState } from "@/lib/vault-state";
import type { VaultView } from "@/lib/types";

/**
 * Renders a place's body only once there is a signed-in owner with a vault and its on-chain view;
 * otherwise the calm state that says why, or the place's skeleton.
 */
export function VaultGate({
  art,
  artWidth = 200,
  signedOut = { title: "Connect your wallet to see your vault.", hint: "Alter never holds your keys." },
  noVault,
  skeleton,
  children,
}: {
  art: ArtName;
  artWidth?: number;
  signedOut?: { title: string; hint?: string };
  noVault: { title: string; hint: string };
  skeleton: ReactNode;
  children: (view: VaultView) => ReactNode;
}) {
  const v = useVaultState();
  if (!v.checked) return <>{skeleton}</>;
  if (!v.signedIn) {
    return <PlaceState illustration="welcome" title={signedOut.title} hint={signedOut.hint} action={<ConnectTray />} />;
  }
  if (!v.hasVault) {
    return (
      <PlaceState
        illustration="no-vault"
        title={noVault.title}
        hint={noVault.hint}
        action={
          <Link href="/habits" className="pill pill-primary">
            Find a habit
          </Link>
        }
      />
    );
  }
  if (!v.view) {
    if (v.viewError) return <PlaceState illustration="error" title="Your vault could not be read just now." hint={v.viewError} />;
    return <>{skeleton}</>;
  }
  return <>{children(v.view)}</>;
}
