import type { ReactNode } from "react";
import { AdvancedButton } from "@/components/advanced-button";
import { ConnectTray } from "@/components/connect-tray";
import { MapRail } from "@/components/map-rail";
import { PausedNote } from "@/components/paused-note";
import { PlaceTransition } from "@/components/place-transition";
import { ThemeButton } from "@/components/theme-button";
import { Wordmark } from "@/components/wordmark";

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="header-fade fixed inset-x-0 top-0 z-40 flex h-[66px] items-center bg-bg px-[18px] md:h-[82px] md:px-10">
        <Wordmark />
        <div className="ml-auto flex items-center gap-3">
          <AdvancedButton />
          <ThemeButton />
          <ConnectTray />
        </div>
      </header>

      <MapRail />

      <main className="px-5 pt-[104px] pb-[calc(112px+env(safe-area-inset-bottom))] md:pt-[128px] md:pr-10 md:pb-24 md:pl-[256px] xl:px-[256px] xl:has-[[data-wide]]:pr-10">
        <div className="mx-auto w-full max-w-[640px] has-[[data-wide]]:max-w-[1280px]">
          <PausedNote />
          <PlaceTransition>{children}</PlaceTransition>
        </div>
      </main>
    </div>
  );
}
