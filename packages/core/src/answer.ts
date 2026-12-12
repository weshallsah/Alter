// STUB (stage 3): signatures from docs/watch/contract.md §2.7. Stage 4 implements.
const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export type Answer =
  | { kind: "do_it" }
  | { kind: "sell_pct"; pct: number }
  | { kind: "sell_units"; amount: string }
  | { kind: "buy_eth"; eth: number }
  | { kind: "sell_pct_if"; pct: number; dropPct: number; windowMin: number }
  | { kind: "buy_eth_if"; eth: number; dropPct: number; windowMin: number }
  | { kind: "no" }
  | { kind: "unknown"; text: string };
export function parseAnswer(_text: string, _ctx: { symbol: string }): Answer {
  return ni("parseAnswer");
}
export function sellUnits(_held: bigint, _pct: number): bigint {
  return ni("sellUnits");
}
