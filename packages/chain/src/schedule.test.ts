import { describe, expect, it } from "vitest";
import { scheduleGone } from "./schedule.js";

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
