import { describe, expect, it } from "vitest";
import {
  citedRefs,
  createSseParser,
  describeCall,
  loadHistory,
  parseRich,
  refPhrase,
  sourceLine,
  starterPrompts,
  toWire,
  type ChatEvent,
  type ChatMessage,
  type Source,
} from "./chat-lib";

describe("createSseParser", () => {
  it("joins frames split across chunks and skips bad ones", () => {
    const got: ChatEvent[] = [];
    const feed = createSseParser((e) => got.push(e));
    feed('event: text\ndata: {"delta":"Hel');
    feed('lo"}\n\nevent: tool\ndata: {"name":"step","payload":{"tool":"read_cards","label":"Reading your cards"}}\n\n');
    feed("event: text\ndata: not json\n\nevent: done\r\ndata: {}\r\n\r\n");
    expect(got).toEqual([
      { event: "text", data: { delta: "Hello" } },
      { event: "tool", data: { name: "step", payload: { tool: "read_cards", label: "Reading your cards" } } },
      { event: "done", data: {} },
    ]);
  });
});

describe("parseRich", () => {
  it("reads paragraphs, lists, bold and citations", () => {
    expect(parseRich("It refused **two** buys [[decision:4]].\n\n- one\n- two")).toEqual([
      {
        t: "p",
        inline: [
          { t: "text", v: "It refused " },
          { t: "bold", v: "two" },
          { t: "text", v: " buys " },
          { t: "ref", ref: "decision:4" },
          { t: "text", v: "." },
        ],
      },
      { t: "ul", items: [[{ t: "text", v: "one" }], [{ t: "text", v: "two" }]] },
    ]);
  });

  it("splits a lead-in line from the list under it", () => {
    expect(parseRich("What I checked:\n- vault [[vault:0x0000000000000000000000000000000000000001]]\n- cards\nThat is all.").map((p) => p.t)).toEqual(["p", "ul", "p"]);
  });

  it("holds back a half-written citation while streaming", () => {
    expect(parseRich("Over your limit [[charter:v", true)).toEqual([{ t: "p", inline: [{ t: "text", v: "Over your limit " }] }]);
  });

  it("lists cited refs once, in order", () => {
    expect(citedRefs("a [[decision:1]] b [[charter:v2]] c [[decision:1]]")).toEqual(["decision:1", "charter:v2"]);
  });
});

const msg = (m: Partial<ChatMessage>): ChatMessage => ({ id: "x", role: "assistant", text: "", blocks: [], sources: {}, status: "done", ...m });

describe("toWire", () => {
  it("sends plain text, drops citations, notes blocks and skips empty answers", () => {
    const wire = toWire([
      msg({ role: "user", text: "why?" }),
      msg({ text: "It refused one [[decision:4]] ." }),
      msg({ text: "" }),
      msg({
        text: "",
        blocks: [{ type: "command", id: "c", command: { kind: "pause_agent", summary: "Pause your vault", calls: [] }, done: { txIds: ["0x0000000000000000000000000000000000000001@1"] } }],
      }),
    ]);
    expect(wire).toEqual([
      { role: "user", content: "why?" },
      { role: "assistant", content: "It refused one." },
      { role: "assistant", content: "(Prepared for the owner to review: Pause your vault. The owner signed it.)" },
    ]);
  });
});

describe("describeCall", () => {
  it("shows the exact values in ETH and the raw signature", () => {
    const d = describeCall({ contractId: "0x0000000000000000000000000000000000000007", fn: "setLimits", args: ["2000000000000000000", "5000000000000000000"], gas: 150_000, label: "x" });
    expect(d.rows).toEqual([
      { label: "Per trade", value: "2 ETH" },
      { label: "Per day", value: "5 ETH" },
      { label: "Gas limit", value: "150,000" },
    ]);
    expect(d.signature).toBe("setLimits(2000000000000000000, 5000000000000000000)");
    expect(describeCall({ contractId: "0x0000000000000000000000000000000000000007", fn: "deposit", args: [], gas: 80_000, payableEth: "1.5", label: "x" }).rows[0]).toEqual({ label: "Sends", value: "1.5 ETH" });
  });
});

describe("starterPrompts", () => {
  it("draws on an armed card, then any card, then teaching one", () => {
    expect(
      starterPrompts([
        { status: "paused", tokenSymbol: "ETHX" },
        { status: "armed", tokenSymbol: "SAUCE" },
      ])[0],
    ).toBe("Why didn't the SAUCE card buy the last dip?");
    expect(starterPrompts([{ status: "paused", tokenSymbol: "ETHX" }])[1]).toBe("Arm the ETHX card");
    expect(starterPrompts([])[0]).toMatch(/^Buy SAUCE when it drops 8% in a day/);
  });
});

describe("loadHistory", () => {
  it("turns a cut-off stream into a stopped message and survives junk", () => {
    expect(loadHistory("nope")).toEqual([]);
    const [m] = loadHistory(JSON.stringify([msg({ status: "streaming", step: "Reading" })]));
    expect(m).toMatchObject({ status: "stopped", step: undefined });
  });
});

describe("citations in the sentence", () => {
  const decision: Source = { ref: "decision:41", kind: "decision", id: "41", label: "Refused · 4 Dec 14:02", facts: [], txId: "0x0000000000000005000000000000000100000000000000020000000000000000" };
  const charter: Source = { ref: "charter:v3", kind: "charter", id: "3", label: "Charter v3", facts: [{ label: "Per trade", value: "2 ETH" }], txId: null };

  it("reads a decision as its time and the Charter as yours", () => {
    expect(refPhrase(decision)).toEqual({ lead: "on ", link: "4 Dec at 14:02" });
    expect(refPhrase(decision, false)).toEqual({ lead: "", link: "4 Dec at 14:02" });
    expect(refPhrase(charter)).toEqual({ lead: "in ", link: "your Charter" });
  });

  it("names what the answer came from, once each, and nothing a tool did not give", () => {
    const sources = { "decision:41": decision, "charter:v3": charter };
    expect(sourceLine("refused [[decision:41]] over [[charter:v3]] and [[decision:41]] [[card:x]]", sources)).toBe("From decision #41 · Charter v3");
    expect(sourceLine("no refs", sources)).toBeNull();
  });
});
