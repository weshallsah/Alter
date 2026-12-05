"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/toast";
import { spring } from "@/lib/motion";
import { VaultStateProvider } from "@/lib/vault-state";
import { WalletProvider } from "@/lib/wallet";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={spring}>
      <ToastProvider>
        <WalletProvider>
          <VaultStateProvider>{children}</VaultStateProvider>
        </WalletProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
