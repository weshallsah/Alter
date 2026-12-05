"use client";

import type { ReactNode } from "react";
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
  noVault,
  skeleton,
  children,
}: {
  art: ArtName;
  artWidth?: number;
  noVault: { title: string; hint: string };
  skeleton: ReactNode;
  children: (view: VaultView) => ReactNode;
}) {
  const v = useVaultState();
  if (!v.checked) return <>{skeleton}</>;
  if (!v.signedIn) {
    return <PlaceState art={art} artWidth={artWidth} title="Connect a wallet to see your vault." hint="Alter shows the vault your wallet owns. It never holds your keys." />;
  }
  if (!v.hasVault) {
    return <PlaceState art={art} artWidth={artWidth} title={noVault.title} hint={noVault.hint} />;
  }
  if (!v.view) {
    if (v.viewError) return <PlaceState art={art} artWidth={artWidth} title="Your vault could not be read just now." hint={v.viewError} />;
    return <>{skeleton}</>;
  }
  return <>{children(v.view)}</>;
}
