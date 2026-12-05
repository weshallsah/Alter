// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const anim = vi.hoisted(() => vi.fn(() => ({ stop: vi.fn() })));
vi.mock("motion/react", async (orig) => ({ ...(await orig<object>()), animate: anim }));

import { DRAIN, HoldButton } from "./hold-button";

afterEach(cleanup);

describe("HoldButton", () => {
  it("drains over about 200 ms with ease-out when let go early", async () => {
    const onComplete = vi.fn(async () => {});
    render(<HoldButton label="Hold to sign" busyLabel="Signing" doneLabel="Signed" description="x" onComplete={onComplete} />);
    const button = screen.getByRole("button");
    fireEvent.keyDown(button, { key: " " });
    await new Promise((r) => setTimeout(r, 120));
    fireEvent.keyUp(button, { key: " " });
    await waitFor(() => expect(anim).toHaveBeenCalled());
    expect(DRAIN).toEqual({ duration: 0.2, ease: "easeOut" });
    expect((anim.mock.calls[0] as unknown[])[1]).toBe(0);
    expect((anim.mock.calls[0] as unknown[])[2]).toBe(DRAIN);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("still fires once held to the end", async () => {
    const onComplete = vi.fn(async () => {});
    render(<HoldButton label="Hold to sign" busyLabel="Signing" doneLabel="Signed" description="x" onComplete={onComplete} holdMs={100} />);
    fireEvent.keyDown(screen.getByRole("button"), { key: " " });
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
  });
});
