import type { ReactNode } from "react";
import { ChatDock } from "@/app/(app)/chat/chat-dock";
import { EligibilityGate } from "@/components/eligibility-gate";
import { DisclaimerFooter } from "@/components/disclaimers";
import { PausedNote } from "@/components/paused-note";
import { PlaceTransition } from "@/components/place-transition";
import { NavTabs, TopBar } from "@/components/top-bar";

export function Shell({ children }: { children: ReactNode }) {
  return (
    <EligibilityGate>
      <ChatDock>
        <div className="min-h-dvh">
          <div className="mx-auto w-full max-w-[1440px] px-4 md:px-10">
            <TopBar />
            <div className="-mx-4 mb-4 lg:hidden">
              <NavTabs layout="row" />
            </div>
          </div>
          <main className="mx-auto w-full max-w-[1440px] px-4 pt-2 pb-[calc(64px+env(safe-area-inset-bottom))] md:px-10 md:pt-4 md:pb-24">
            {/* Places not yet on the tile grid keep their reading column; data-wide opts a place into the full width. */}
            <div className="mx-auto w-full max-w-[640px] has-[[data-wide]]:max-w-none">
              <PausedNote />
              <PlaceTransition>{children}</PlaceTransition>
            </div>
          </main>
          <DisclaimerFooter />
        </div>
      </ChatDock>
    </EligibilityGate>
  );
}
