import { LISTED_TOKENS } from "@alter/core";
import { describe, expect, it } from "vitest";
import { buildIconIndex, EMPTY_INDEX, LOCAL_LOGOS, resolveTokenIcon } from "./token-icons";

const CDN = "https://d1grbdlekdv9wn.cloudfront.net/icons/tokens";

// Shaped like SaucerSwap's testnet GET /tokens, including its rough edges.
const LIST = [
  { id: "0.0.1183558", symbol: "SAUCE", icon: `${CDN}/0.0.1183558.png` },
  { id: "0.0.2231533", symbol: "HBARX", icon: `${CDN}/0.0.2231533.png` },
  { id: "0.0.5449", symbol: "USDC", icon: `${CDN}/0.0.5449.png` },
  { id: "0.0.9001", symbol: "USDC", icon: `${CDN}/0.0.9001.png` }, // a second USDC
  { id: "0.0.9002", symbol: "usdc", icon: null }, // a third, no logo
  { id: "0.0.5529", symbol: "DAI", icon: `${CDN}/0.0.5529.png` },
  { id: "0.0.5599", symbol: "ALPHA", icon: null }, // listed, no logo
  { id: "0.0.9003", symbol: "ALPHA", icon: `${CDN}/0.0.9003.png` }, // a namesake with one
  { id: "0.0.5365", symbol: "CLXY", icon: `${CDN}/0.0.5365.png` },
  { id: "0.0.7000", symbol: "SOLO", icon: `${CDN}/0.0.7000.jpeg` },
  { id: "0.0.7001", symbol: "TWIN", icon: `${CDN}/a.png` },
  { id: "0.0.7002", symbol: "TWIN", icon: `${CDN}/b.png` },
  { id: "0.0.7003", symbol: "BLANK", icon: "" },
  { id: "0.0.7004", symbol: "HTTP", icon: "http://example.com/x.png" },
  { id: "0.0.7005", symbol: "JS", icon: "javascript:alert(1)" },
  { id: "not-an-id", symbol: "BAD", icon: `${CDN}/bad.png` },
  { symbol: "NOID", icon: `${CDN}/noid.png` },
];

describe("buildIconIndex", () => {
  const index = buildIconIndex(LIST);

  it("maps every token with an https logo by ID", () => {
    expect(index.byId["0.0.2231533"]).toBe(`${CDN}/0.0.2231533.png`);
    expect(index.byId["0.0.7000"]).toBe(`${CDN}/0.0.7000.jpeg`);
    expect(index.byId["0.0.9001"]).toBe(`${CDN}/0.0.9001.png`);
  });

  it("drops empty, non-https and script logos, and entries without a token ID", () => {
    for (const id of ["0.0.7003", "0.0.7004", "0.0.7005", "0.0.5599", "not-an-id"]) expect(index.byId[id]).toBeUndefined();
    expect(Object.values(index.byId).some((u) => u.includes("noid"))).toBe(false);
  });

  it("gives a listed symbol its listed token's logo, even when namesakes exist", () => {
    expect(index.bySymbol.USDC).toBe(`${CDN}/0.0.5449.png`);
    expect(index.bySymbol.HBARX).toBe(`${CDN}/0.0.2231533.png`);
  });

  it("never gives a listed token without a logo a namesake's logo", () => {
    expect(index.bySymbol.ALPHA).toBeUndefined();
  });

  it("maps an unlisted symbol only when one token with a logo carries it", () => {
    expect(index.bySymbol.SOLO).toBe(`${CDN}/0.0.7000.jpeg`);
    expect(index.bySymbol.TWIN).toBeUndefined();
  });

  it("takes an empty or junk list", () => {
    expect(buildIconIndex([])).toEqual(EMPTY_INDEX);
    expect(buildIconIndex([{}, { id: 5 }, { id: "0.0.1", icon: 7 }] as never)).toEqual(EMPTY_INDEX);
  });
});

describe("resolveTokenIcon", () => {
  const index = buildIconIndex(LIST);

  it("serves the logos we ship first, HBAR included", () => {
    expect(resolveTokenIcon(index, { symbol: "HBAR" })).toBe(LOCAL_LOGOS.HBAR);
    expect(resolveTokenIcon(index, { symbol: "sauce", tokenId: "0.0.1183558" })).toBe(LOCAL_LOGOS.SAUCE);
    expect(resolveTokenIcon(EMPTY_INDEX, { symbol: "WBTC" })).toBe(LOCAL_LOGOS.WBTC);
  });

  it("finds a token by ID before symbol, so the right USDC gets its own logo", () => {
    expect(resolveTokenIcon(index, { symbol: "USDC", tokenId: "0.0.9001" })).toBe(`${CDN}/0.0.9001.png`);
    expect(resolveTokenIcon(index, { symbol: "USDC" })).toBe(`${CDN}/0.0.5449.png`);
  });

  it("finds a token whose symbol field holds its ID", () => {
    expect(resolveTokenIcon(index, { symbol: "0.0.7000" })).toBe(`${CDN}/0.0.7000.jpeg`);
  });

  it("falls back to the symbol when the ID has no logo", () => {
    expect(resolveTokenIcon(index, { symbol: "SOLO", tokenId: "0.0.123" })).toBe(`${CDN}/0.0.7000.jpeg`);
  });

  it("answers null for the coin when nothing matches", () => {
    expect(resolveTokenIcon(index, { symbol: "ALPHA", tokenId: "0.0.5599" })).toBeNull();
    expect(resolveTokenIcon(index, { symbol: "TWIN" })).toBeNull();
    expect(resolveTokenIcon(index, { symbol: "" })).toBeNull();
    expect(resolveTokenIcon(index, {})).toBeNull();
    expect(resolveTokenIcon(EMPTY_INDEX, { symbol: "DAI", tokenId: "0.0.5529" })).toBeNull();
  });

  it("has a logo for every listed token SaucerSwap has one for", () => {
    for (const t of LISTED_TOKENS) {
      const src = resolveTokenIcon(index, { symbol: t.symbol });
      if (t.symbol === "ALPHA") expect(src).toBeNull();
      else expect(src, t.symbol).toBeTruthy();
    }
  });
});
