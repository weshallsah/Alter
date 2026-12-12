"use client";

import { CoachList } from "@/components/coach/coach-list";
import type { Block } from "../chat-lib";
import { BlockHead, type Update } from "./bits";

type Coach = Extract<Block, { type: "coach" }>;

/** What the owner is doing wrong, under the answer: the same rows and Apply as the Suggestions tile. */
export function CoachBlock({ block, update }: { block: Coach; update: Update<Coach> }) {
  return (
    <article className="tile p-5 md:p-5" data-testid="chat-coach">
      <BlockHead title="What to fix" sub={`${block.findings.length} ${block.findings.length === 1 ? "thing" : "things"} your Charter keeps refusing`} />
      <div className="mt-4">
        <CoachList findings={block.findings} done={block.done} onDone={(key, what) => update((b) => ({ ...b, done: { ...b.done, [key]: what } }))} />
      </div>
    </article>
  );
}
