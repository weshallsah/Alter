import { describe, expect, it } from "vitest";
import { MAX_TURNS, NO_KEY_MESSAGE, SUGGESTIONS, chatError, citationHref, keepClear, overlaps, parseSavedChat, serializeChat, type ChatTurn } from "./chat";

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const viewport = { width: 1440, height: 900 };
const turn = (id: number, over: Partial<ChatTurn> = {}): ChatTurn => ({ id, question: `q${id}`, reply: { answer: "a", citations: [], cardRequest: null }, error: null, ...over });

describe("suggested questions", () => {
  it("four, including the daily limit and teaching a habit", () => {
    expect(SUGGESTIONS).toHaveLength(4);
    expect(SUGGESTIONS).toContain("How much of my daily limit is left?");
    expect(SUGGESTIONS).toContain("How do I teach a new habit?");
  });
});

describe("keep clear of Approve, Reject and confirm dialogs", () => {
  const panel = box(1020, 300, 1420, 812);
  const launcher = box(1250, 830, 1424, 886);

  it("overlap needs shared area; touching edges do not count", () => {
    expect(overlaps(box(0, 0, 10, 10), box(5, 5, 15, 15))).toBe(true);
    expect(overlaps(box(0, 0, 10, 10), box(10, 0, 20, 10))).toBe(false);
  });

  it("minimises the open panel when it would cover an approval's buttons", () => {
    expect(keepClear({ panel, launcher }, [box(1100, 400, 1300, 440)], viewport)).toEqual({ minimise: true, hideLauncher: false });
  });

  it("stays open when the buttons are elsewhere on screen", () => {
    expect(keepClear({ panel, launcher }, [box(100, 400, 400, 440)], viewport)).toEqual({ minimise: false, hideLauncher: false });
  });

  it("ignores buttons scrolled off screen", () => {
    expect(keepClear({ panel, launcher }, [box(1100, -400, 1300, -360)], viewport).minimise).toBe(false);
  });

  it("hides the launcher while it sits on a confirm dialog", () => {
    expect(keepClear({ panel: null, launcher }, [box(900, 820, 1440, 900)], viewport)).toEqual({ minimise: false, hideLauncher: true });
  });

  it("on a phone the full-width box gives way to any visible approval", () => {
    const phone = { width: 390, height: 844 };
    expect(keepClear({ panel: box(0, 127, 390, 844), launcher: null }, [box(16, 500, 374, 548)], phone).minimise).toBe(true);
  });
});

describe("the saved conversation", () => {
  it("round-trips open state and turns", () => {
    const saved = { open: true, turns: [turn(1), turn(2)] };
    expect(parseSavedChat(serializeChat(saved))).toEqual(saved);
  });

  it("drops a question still waiting when the page went away", () => {
    const saved = parseSavedChat(serializeChat({ open: true, turns: [turn(1), turn(2, { reply: null })] }));
    expect(saved.turns.map((t) => t.id)).toEqual([1]);
  });

  it("keeps failed turns so they can be retried", () => {
    expect(parseSavedChat(serializeChat({ open: false, turns: [turn(1, { reply: null, error: "x" })] })).turns).toHaveLength(1);
  });

  it("keeps only the latest turns", () => {
    const many = Array.from({ length: MAX_TURNS + 5 }, (_, i) => turn(i + 1));
    expect(parseSavedChat(serializeChat({ open: false, turns: many })).turns[0].id).toBe(6);
  });

  it("malformed storage gives an empty, closed chat", () => {
    expect(parseSavedChat("{nope")).toEqual({ open: false, turns: [] });
    expect(parseSavedChat(JSON.stringify({ open: true, turns: [{ id: "x" }, { id: 1, question: "q", reply: { answer: 3 } }] }))).toEqual({ open: true, turns: [] });
    expect(parseSavedChat(null)).toEqual({ open: false, turns: [] });
  });
});

describe("links and errors", () => {
  it("uses the link the API sent, else the exact trade or habit", () => {
    expect(citationHref({ ref: "decision:12", href: "#decision-12" })).toBe("#decision-12");
    expect(citationHref({ ref: "decision:12" })).toBe("#decision-12");
    expect(citationHref({ ref: "card:abc" })).toBe("#card-abc");
    expect(citationHref({ ref: "charter:v3" })).toBe("#limits");
  });

  it("no LLM key: a plain message and no retry", () => {
    expect(chatError("Chat needs LLM_API_KEY in .env.")).toEqual({ error: NO_KEY_MESSAGE, noKey: true });
  });

  it("other failures say what happened and to try again", () => {
    const e = chatError("The assistant could not answer just now. Try again in a moment.");
    expect(e.noKey).toBe(false);
    expect(e.error).toMatch(/try again/i);
  });
});
