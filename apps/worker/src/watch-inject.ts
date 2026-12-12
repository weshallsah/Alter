// STUB (stage 3): signature from docs/watch/contract.md §5 (Fixtures). Stage 6 implements, with the CLI
// `tsx watch-inject.ts --job N`, which refuses unless WATCH_FIXTURES=1.
import type { Db } from "@alter/db";

export function injectFixtures(_db: Db, _job: 1 | 2 | 3, _now: Date, _fixtureDir: string): Promise<{ bars: number; news: number; ticker: string }> {
  throw new Error("not implemented: injectFixtures");
}
