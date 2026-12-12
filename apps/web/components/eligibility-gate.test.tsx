// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DisclaimerFooter } from "@/components/disclaimers";
import { EligibilityGate } from "@/components/eligibility-gate";
import { DISCLAIMER_COINBASE_VERBATIM } from "@/lib/disclaimers";
import { ELIGIBILITY_KEY } from "@/lib/eligibility";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const app = () => (
  <EligibilityGate>
    <p>the app</p>
  </EligibilityGate>
);

describe("eligibility gate", () => {
  it("blocks the app until both boxes are ticked, then persists", async () => {
    render(app());
    const cont = await screen.findByRole("button", { name: "Continue" });
    expect(screen.queryByText("the app")).toBeNull();
    expect((cont as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I am 18 or older"));
    expect((cont as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(
      screen.getByLabelText(
        /I am not located in the United States or a restricted jurisdiction/,
      ),
    );
    expect((cont as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cont);
    expect(screen.getByText("the app")).toBeTruthy();
    expect(
      Number.isNaN(Date.parse(localStorage.getItem(ELIGIBILITY_KEY) ?? "")),
    ).toBe(false);
  });

  it("offers a Leave link", async () => {
    render(app());
    const leave = await screen.findByRole("link", { name: "Leave" });
    expect(leave.getAttribute("href")).toContain("base.org");
  });

  it("does not render when already confirmed", async () => {
    localStorage.setItem(ELIGIBILITY_KEY, new Date().toISOString());
    render(app());
    expect(await screen.findByText("the app")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("verbatim sentence", () => {
  it("is in the footer exactly", () => {
    expect(DISCLAIMER_COINBASE_VERBATIM).toBe(
      "Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S.",
    );
    render(<DisclaimerFooter />);
    expect(
      screen.getByText(
        "Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S.",
      ),
    ).toBeTruthy();
  });
});
