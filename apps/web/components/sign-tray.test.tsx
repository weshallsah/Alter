// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import { useTray } from "@/components/tray";
import type { Call } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { SignTray } from "./sign-tray";

const w = vi.hoisted(() => ({ current: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));

const calls: Call[] = [
  { contractId: "0.0.7001", fn: "setPaused", args: [true], gas: 100_000, label: "Pause your vault" },
  { contractId: "0.0.7001", fn: "setLimits", args: ["100000000", "300000000"], gas: 150_000, label: "Set your limits" },
];

function Harness({ commit, plan = calls }: { commit: (ids: string[]) => Promise<void>; plan?: Call[] }) {
  const tray = useTray();
  return (
    <>
      <button type="button" onClick={tray.show}>
        Open
      </button>
      <button type="button" onClick={tray.close}>
        Shut
      </button>
      <SignTray tray={tray} reviewTitle="Review" plan={async () => plan} commit={commit} done={{ title: "Saved", text: "Saved.", toast: "Saved" }} />
    </>
  );
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });

beforeEach(() => {
  w.current = fakeWallet();
  sessionStorage.clear();
});

/** Calls no other test signs, so the module-level store starts empty for them. */
const own = (tag: string): Call[] => calls.map((c) => ({ ...c, label: `${c.label} (${tag})` }));

async function closeAndReopen() {
  fireEvent.click(screen.getByText("Shut"));
  await new Promise((r) => setTimeout(r, 350));
  fireEvent.click(screen.getByText("Open"));
}
afterEach(cleanup);

describe("SignTray", () => {
  it("never signs again when only the commit failed", async () => {
    let n = 0;
    w.current.signCall = vi.fn(async () => `0.0.42@170000000${++n}.000000000`);
    const commit = vi.fn().mockRejectedValueOnce(new Error("Alter is down.")).mockResolvedValueOnce(undefined);
    render(
      <ToastProvider>
        <Harness commit={commit} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Sign 2 calls"));
    expect((await screen.findAllByText("Your signatures are done, but Alter could not save them: Alter is down.")).length).toBeGreaterThan(0);
    fireEvent.click(await button("Try again"));
    await screen.findByText("Saved.");
    expect(w.current.signCall).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[1]![0]).toEqual(["0.0.42@1700000001.000000000", "0.0.42@1700000002.000000000"]);
  });

  it("signs only the calls left after a wallet failure", async () => {
    const signCall = vi
      .fn()
      .mockResolvedValueOnce("0.0.42@1.1")
      .mockRejectedValueOnce(Object.assign(new Error("The vault refused the call."), { txId: "0.0.42@2.2" }))
      .mockResolvedValueOnce("0.0.42@3.3");
    w.current.signCall = signCall;
    const commit = vi.fn(async () => {});
    render(
      <ToastProvider>
        <Harness commit={commit} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Sign 2 calls"));
    const view = await screen.findByRole("link", { name: "View" });
    expect(view.getAttribute("href")).toBe("https://hashscan.io/testnet/transaction/0.0.42-2-2");
    fireEvent.click(await button("Sign the rest"));
    await screen.findByText("Saved.");
    expect(signCall).toHaveBeenCalledTimes(3);
    expect(signCall.mock.calls[2]![0]).toBe(calls[1]);
    expect(commit).toHaveBeenCalledWith(["0.0.42@1.1", "0.0.42@3.3"]);
  });

  it("keeps signatures when the tray closes after only the commit failed", async () => {
    const plan = own("close");
    let n = 0;
    w.current.signCall = vi.fn(async () => `0.0.42@180000000${++n}.000000000`);
    const commit = vi.fn().mockRejectedValueOnce(new Error("Alter is down.")).mockResolvedValueOnce(undefined);
    render(
      <ToastProvider>
        <Harness commit={commit} plan={plan} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Sign 2 calls"));
    await button("Try again");
    await closeAndReopen();
    fireEvent.click(await button("Try again"));
    await screen.findByText("Saved.");
    expect(w.current.signCall).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[1]![0]).toEqual(["0.0.42@1800000001.000000000", "0.0.42@1800000002.000000000"]);
    expect(sessionStorage.length).toBe(0);
  });

  it("asks only for the rest after closing mid-way", async () => {
    const plan = own("midway");
    const signCall = vi.fn().mockResolvedValueOnce("0.0.42@4.4").mockRejectedValueOnce(new Error("You cancelled.")).mockResolvedValueOnce("0.0.42@5.5");
    w.current.signCall = signCall;
    const commit = vi.fn(async () => {});
    render(
      <ToastProvider>
        <Harness commit={commit} plan={plan} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Sign 2 calls"));
    await button("Sign the rest");
    await closeAndReopen();
    fireEvent.click(await button("Sign the rest"));
    await screen.findByText("Saved.");
    expect(signCall).toHaveBeenCalledTimes(3);
    expect(signCall.mock.calls[2]![0]).toEqual(plan[1]);
    expect(commit).toHaveBeenCalledWith(["0.0.42@4.4", "0.0.42@5.5"]);
  });

  it("restores signatures from the session after a reload", async () => {
    const plan = own("reload");
    sessionStorage.setItem(`alter.signed:${JSON.stringify(plan)}`, JSON.stringify(["0.0.42@6.6", "0.0.42@7.7"]));
    const commit = vi.fn(async () => {});
    render(
      <ToastProvider>
        <Harness commit={commit} plan={plan} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Try again"));
    await screen.findByText("Saved.");
    expect(w.current.signCall).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledWith(["0.0.42@6.6", "0.0.42@7.7"]);
  });

  it("commits a signature the wallet sends after Cancel", async () => {
    const plan = own("late").slice(0, 1);
    let late!: (txId: string) => Promise<void> | void;
    w.current.signCall = vi.fn(async (_call: Call, opts?: { onLate?: (txId: string) => Promise<void> | void }) => {
      late = opts!.onLate!;
      throw new Error("You cancelled.");
    });
    const commit = vi.fn(async () => {});
    render(
      <ToastProvider>
        <Harness commit={commit} plan={plan} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await button("Sign"));
    await button("Sign");
    await act(async () => {
      await late("0.0.42@8.8");
    });
    expect(commit).toHaveBeenCalledWith(["0.0.42@8.8"]);
    await screen.findByText("Saved.");
    expect(sessionStorage.length).toBe(0);
  });
});
