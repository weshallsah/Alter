import { habitSentenceVariants, type Habit } from "@alter/core";
import { z } from "zod";

// The only use of an LLM in Alter: choosing which of three code-built sentences
// about a habit reads best. The model writes nothing that is shown: its answer
// is kept only if it is exactly one of those sentences
// (sentenceUsesOnlyHabitNumbers() in @alter/core); otherwise the first is shown.

export const WordingSchema = z.object({ sentence: z.string() });

export function wordingPrompt(habit: Habit, tokenSymbol: string, _sentence: string): string {
  return [
    "Below are three sentences that say the same thing about how a person trades.",
    "Pick the one that reads most naturally to that person and return it, copied exactly, character for character.",
    "Do not change, add or remove a word or a number.",
    "",
    ...habitSentenceVariants(habit, tokenSymbol).map((s, i) => `${i + 1}. ${s}`),
  ].join("\n");
}
