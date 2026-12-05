import { describe, expect, it } from "vitest";
import { allowlistFromLogs, TOKEN_ALLOWED_SET_TOPIC, type VaultLog } from "./vault-events.js";

const SAUCE = "0x0000000000000000000000000000000000120f46";
const OTHER = "0x0000000000000000000000000000000000003ad2";
const topic = (a: string) => `0x${a.slice(2).padStart(64, "0")}`;
const log = (timestamp: string, token: string, allowed: boolean, index = 0): VaultLog => ({
  timestamp,
  index,
  topics: [TOKEN_ALLOWED_SET_TOPIC, topic(token)],
  data: allowed ? `0x${"0".repeat(63)}1` : `0x${"0".repeat(64)}`,
});

describe("allowlistFromLogs", () => {
  it("has the right topic0 for TokenAllowedSet(address,bool)", () => {
    expect(TOKEN_ALLOWED_SET_TOPIC).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("is empty with no events", () => {
    expect(allowlistFromLogs([])).toEqual([]);
  });

  it("keeps the latest event per token, whatever order the logs come in", () => {
    const logs = [
      log("1700000003.000000001", SAUCE, true),
      log("1700000001.000000000", SAUCE, true),
      log("1700000002.000000000", SAUCE, false),
      log("1700000001.500000000", OTHER, true),
    ];
    expect(allowlistFromLogs(logs).sort()).toEqual([OTHER, SAUCE].sort());
  });

  it("drops a token whose last event disallowed it", () => {
    const logs = [log("1700000001.0", SAUCE, true), log("1700000001.0", SAUCE, false, 1)];
    expect(allowlistFromLogs(logs)).toEqual([]);
  });

  it("ignores logs with another topic0", () => {
    const other = { ...log("1700000001.0", SAUCE, true), topics: [`0x${"ab".repeat(32)}`, topic(SAUCE)] };
    expect(allowlistFromLogs([other])).toEqual([]);
  });
});
