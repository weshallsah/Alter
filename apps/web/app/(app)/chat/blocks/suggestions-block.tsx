"use client";

import { motion } from "motion/react";
import { spring } from "@/lib/motion";
import type { Block } from "../chat-lib";
import type { Update } from "./bits";

type Suggestions = Extract<Block, { type: "suggestions" }>;

/** Tappable next steps: the same soft pills as the first prompts; a tap sends it as your message. */
export function SuggestionsBlock({ block, update, onSend, disabled }: { block: Suggestions; update: Update<Suggestions>; onSend: (text: string) => void; disabled: boolean }) {
  return (
    <ul className="flex flex-wrap gap-2 pl-10" aria-label="Suggestions">
      {block.items.map((item, i) => (
        <motion.li key={item} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }} className="flex">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              update((b) => ({ ...b, picked: item }));
              onSend(item);
            }}
            className="min-h-10 rounded-[20px] bg-bubble px-4 py-2.5 text-left text-[14px] leading-5 tracking-[-0.01em] text-ink transition-colors duration-150 hover:bg-tile-hi disabled:opacity-60"
          >
            {item}
          </button>
        </motion.li>
      ))}
    </ul>
  );
}
