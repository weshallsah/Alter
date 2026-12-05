import { describe, expect, it } from "vitest";
import { agentKeyState, ZERO_ADDRESS } from "./agent-key.js";

const own = { accountId: "0.0.7000", evmAddress: "0xAbCdEf0000000000000000000000000000001234" };
const longZero = "0x0000000000000000000000000000000000001b58"; // 0.0.7000

describe("agentKeyState", () => {
  it("is revoked when the vault's agent is the zero address", () => {
    const s = agentKeyState(ZERO_ADDRESS, own);
    expect(s.state).toBe("revoked");
    expect(s.state === "revoked" && s.message).toMatch(/revoked the agent's key on the vault \(setAgent\(0\)\)/);
  });

  it("is ours for this account's EVM alias, in any letter case, or its long-zero address", () => {
    expect(agentKeyState(own.evmAddress.toLowerCase(), own)).toEqual({ state: "ours" });
    expect(agentKeyState(own.evmAddress.toUpperCase().replace("0X", "0x"), own)).toEqual({ state: "ours" });
    expect(agentKeyState(longZero, own)).toEqual({ state: "ours" });
    expect(agentKeyState(longZero, { ...own, evmAddress: null })).toEqual({ state: "ours" });
  });

  it("is other when the key was handed to another account", () => {
    const alias = agentKeyState("0x9999999999999999999999999999999999999999", own);
    expect(alias).toMatchObject({ state: "other", agent: "0x9999999999999999999999999999999999999999" });
    const id = agentKeyState("0x0000000000000000000000000000000000001b59", { ...own, evmAddress: null });
    expect(id).toMatchObject({ state: "other", agent: "0.0.7001" });
    expect(id.state === "other" && id.message).toMatch(/not this worker's account 0\.0\.7000/);
  });

  it("is unknown, not other, when the vault holds an alias and this worker's alias was not read", () => {
    expect(agentKeyState(own.evmAddress, { ...own, evmAddress: null }).state).toBe("unknown");
  });
});
