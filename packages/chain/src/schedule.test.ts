import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mirrorTransactionId, scheduleGone, scheduleSignProblem, type MirrorTransaction } from "./schedule.js";

/** Recorded from the testnet mirror node: the owner's ScheduleSign of schedule 0.0.11745863 in the demo run. */
const signed = JSON.parse(readFileSync(new URL("./__fixtures__/schedule-sign.testnet.json", import.meta.url), "utf8")).transactions as MirrorTransaction[];
const SIGN_TX = "0.0.11745312@1796475855.401196022";

const created = "1796423369.809619104";
const at = (secondsAfter: number) => (1796423369 + secondsAfter) * 1000;

describe("scheduleGone", () => {
  it("is null while the schedule can still be signed", () => {
    expect(scheduleGone({ executed_timestamp: null, deleted: false, expiration_time: null, consensus_timestamp: created }, at(60))).toBeNull();
    expect(scheduleGone({ executed_timestamp: null, consensus_timestamp: created }, at(30 * 60))).toBeNull();
  });
  it("reports a deleted schedule", () => {
    expect(scheduleGone({ executed_timestamp: null, deleted: true, consensus_timestamp: created }, at(60))).toBe("deleted");
  });
  it("reports expiry 30 minutes after creation when the mirror node gives no expiry time", () => {
    expect(scheduleGone({ executed_timestamp: null, expiration_time: null, consensus_timestamp: created }, at(31 * 60 + 5))).toBe("expired");
  });
  it("uses an explicit expiry time when there is one", () => {
    const info = { executed_timestamp: null, expiration_time: "1796430000.000000000", consensus_timestamp: created };
    expect(scheduleGone(info, at(31 * 60 + 5))).toBeNull();
    expect(scheduleGone(info, 1796430100 * 1000)).toBe("expired");
  });
  it("is never gone once it has run, and unknown when there is no time to go by", () => {
    expect(scheduleGone({ executed_timestamp: "1796423400.000000001", deleted: false, consensus_timestamp: created }, at(99999))).toBeNull();
    expect(scheduleGone({ executed_timestamp: null }, at(99999))).toBeNull();
  });
});

describe("scheduleSignProblem", () => {
  it("accepts the owner's successful ScheduleSign of the schedule", () => {
    expect(scheduleSignProblem(signed, SIGN_TX, "0.0.11745863", "0.0.11745312")).toBeNull();
  });
  it("names what is wrong otherwise", () => {
    expect(scheduleSignProblem(signed, SIGN_TX, "0.0.11745864", "0.0.11745312")).toBe("wrong_schedule");
    expect(scheduleSignProblem(signed, SIGN_TX, "0.0.11745863", "0.0.99")).toBe("wrong_payer");
    expect(scheduleSignProblem(signed.map((t) => ({ ...t, result: "INVALID_SIGNATURE" })), SIGN_TX, "0.0.11745863", "0.0.11745312")).toBe("failed");
    expect(scheduleSignProblem(signed.filter((t) => t.name !== "SCHEDULESIGN"), SIGN_TX, "0.0.11745863", "0.0.11745312")).toBe("not_schedule_sign");
    expect(scheduleSignProblem([], SIGN_TX, "0.0.11745863", "0.0.11745312")).toBe("not_found");
    expect(scheduleSignProblem(signed, "nonsense", "0.0.11745863", "0.0.11745312")).toBe("bad_id");
  });
  it("spells transaction IDs the mirror node's way", () => {
    expect(mirrorTransactionId(SIGN_TX)).toBe("0.0.11745312-1796475855-401196022");
    expect(mirrorTransactionId("0.0.11745312-1796475855-401196022")).toBe("0.0.11745312-1796475855-401196022");
    expect(mirrorTransactionId("0.0.1@1/../x")).toBeNull();
  });
});
