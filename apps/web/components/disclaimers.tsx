import { cx } from "@/lib/cx";
import { DISCLAIMER_COINBASE_VERBATIM, DISCLAIMER_ELIGIBILITY, DISCLAIMER_NO_ADVICE, DISCLAIMER_TEST_TOKENS, isTestStock, TEST_STOCK_NOTE } from "@/lib/disclaimers";

/** The disclaimers as a list; `only` picks a subset for a tight spot. */
export function Disclaimers({ only, className }: { only?: (1 | 2 | 3 | 4)[]; className?: string }) {
  const all: [1 | 2 | 3 | 4, string][] = [
    [1, DISCLAIMER_TEST_TOKENS],
    [2, DISCLAIMER_ELIGIBILITY],
    [3, DISCLAIMER_NO_ADVICE],
    [4, DISCLAIMER_COINBASE_VERBATIM],
  ];
  return (
    <ul className={cx("flex flex-col gap-1", className)} data-testid="disclaimers">
      {all
        .filter(([n]) => !only || only.includes(n))
        .map(([n, text]) => (
          <li key={n}>{text}</li>
        ))}
    </ul>
  );
}

/** The persistent notice at the foot of every signed-in page. */
export function DisclaimerFooter() {
  return (
    <footer role="contentinfo" aria-label="Disclaimers" className="mx-auto w-full max-w-[1440px] px-4 pb-[calc(24px+env(safe-area-inset-bottom))] text-[12px] leading-[16px] text-sub md:px-10">
      <p className="mb-1 font-medium">Base Sepolia test network only.</p>
      <Disclaimers />
    </footer>
  );
}

/** " (testnet, not a real stock)" after a test token's name; nothing for any other token. */
export function TestStockTag({ symbol, className }: { symbol?: string | null; className?: string }) {
  if (!isTestStock(symbol)) return null;
  return <span className={cx("font-normal text-sub", className)}> {TEST_STOCK_NOTE}</span>;
}
