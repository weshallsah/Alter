// The S-PLAN exit plan of docs/exits/contract.md §8 as the api sends it (JSON-safe), for the stage-7 web tests.
export const EXIT_TOKEN = "0x0000000000000000000000000000000000120f46";

const SL_SENTENCE = "Sell 25% of your tAAPL when it is 6% below your average buy price (0.00094 ETH a token after fees).";
const TP_SENTENCE = "Sell 25% of your tAAPL when it is 4% above your average buy price (0.00104 ETH a token after fees).";
export const BASIS_NOTE = "There are too few tAAPL prices to measure its typical move, so these are Alter's defaults: 4% and 6%.";
export const SHARE_NOTE = "You haven't sold tAAPL from this vault, so each sale is 25%.";
export const PAST_NOTE = "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once.";

const leg = (name: "stop_loss" | "take_profit", over: Record<string, unknown> = {}) => {
  const sl = name === "stop_loss";
  const linePct = sl ? -6 : 4;
  return {
    leg: name,
    linePct,
    lineEth: sl ? 0.00094 : 0.00104,
    sellPct: 25,
    minSellPct: 1,
    shareFrom: "default",
    adjusted: null,
    sellUnits: "250",
    saleEth: sl ? 0.235 : 0.26,
    quoteEthPerToken: 0.00099452,
    asks: false,
    pastLine: false,
    card: {
      sourceText: `Suggested by Alter: When tAAPL sells for ${Math.abs(linePct)}% or more ${sl ? "below" : "above"} your average buy price, sell 25% of the tAAPL held, at most once every 5 minutes, once each time the price crosses that line.`,
      conditions: { costChangePct: linePct, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: EXIT_TOKEN, sellPct: 25 },
      exit: { leg: name },
    },
    sentence: sl ? SL_SENTENCE : TP_SENTENCE,
    notes: [] as string[],
    ...over,
  };
};

export function exitPlanFixture(o: { legs?: ("stop_loss" | "take_profit")[]; pastLine?: boolean } = {}) {
  const names = o.legs ?? ["stop_loss", "take_profit"];
  const legs = names.map((n) => (o.pastLine && n === "stop_loss" ? leg(n, { pastLine: true, notes: [PAST_NOTE] }) : leg(n)));
  return {
    tokenId: EXIT_TOKEN,
    tokenSymbol: "tAAPL",
    decimals: 0,
    heldUnits: "1000",
    knownUnits: "1000",
    unknownCostUnits: "0",
    avgCostEth: 0.001,
    priceEth: o.pastLine ? 0.00093 : 0.001,
    vsCostPct: o.pastLine ? -7 : 0,
    basis: "default",
    move: null,
    floorPct: 1.8,
    usualSell: null,
    legs,
    dropped: [],
    pastLine: o.pastLine ? "stop_loss" : null,
    notes: [BASIS_NOTE, SHARE_NOTE],
    sentence: [...legs.map((l) => l.sentence), ...legs.flatMap((l) => l.notes), BASIS_NOTE, SHARE_NOTE].join(" "),
    lastBuy: { block: "1", logIndex: 0 },
  };
}

export const ALLOW_CALL = {
  contractId: "0x0000000000000000000000000000000000001b59",
  fn: "setTokenAllowed",
  args: [EXIT_TOKEN, true],
  gas: 100000,
  label: "Let your vault trade tAAPL",
};
