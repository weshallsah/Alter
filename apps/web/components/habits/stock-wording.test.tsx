// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyLine } from "@/lib/suggestions";
import { VAULT_ERRORS } from "@/lib/wallet/revert";
import { MAKE_CARD_DEFAULTS, parseMakeCard } from "./make-card";
import { readPool } from "@/lib/token-pool";
import { resetDemoTokens, TokenPicker } from "./token-picker";

/** The owner is trading stocks. The word "token" may only appear in the compliance sentences, never in the app's own copy. */
const ALLOWED = [/tAAPL, tNVDA and tTSLA are practice stocks[^.]*\./g, /Coinbase tokenized stocks[^.]*\./g, /Tokenized stocks are only[^.]*\.[^.]*practice stocks[^.]*\./g];
const standalone = (text: string) => ALLOWED.reduce((t, re) => t.replace(re, ""), text).match(/\btokens?\b/gi) ?? [];

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);

describe("user-facing wording says stock, not token", () => {
  beforeEach(resetDemoTokens);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("the stock picker, its address box and its labels", async () => {
    const tokens = [
      { symbol: "tAAPL", name: "Test AAPL (testnet, not a real stock)", address: A },
      { symbol: "tNVDA", name: "Test NVDA (testnet, not a real stock)", address: B },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ tokens }), { status: 200, headers: { "content-type": "application/json" } })));
    const { container } = render(<TokenPicker value="" onChange={() => {}} selected={[A]} onSelectedChange={() => {}} pool={{ state: "idle" } as never} buyEth={null} />);
    fireEvent.click(await screen.findByText("Search stocks"));
    const seen = [container.textContent ?? "", ...[...container.querySelectorAll("[aria-label],[placeholder]")].map((e) => `${e.getAttribute("aria-label")} ${e.getAttribute("placeholder")}`)].join(" | ");
    expect(seen).toContain("Search a stock by name");
    expect(standalone(seen)).toEqual([]);
  });

  it("messages the dashboard, habits, charter and arm flows show", () => {
    const messages = [
      emptyLine(null),
      ...Object.values(VAULT_ERRORS).map((e) => e.words),
      readPool(A, 404, {}).state === "none" ? (readPool(A, 404, {}) as { message: string }).message : "",
      (readPool(A, 500, {}) as { message: string }).message,
      (parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: "nope" }) as { error: string }).error,
    ];
    expect(standalone(messages.join(" | "))).toEqual([]);
  });
});
