/** Stored by the api when the owner signed but the mirror node did not yet show the scheduled call's result. */
export const SIGNED_NOT_YET_EXECUTED = "SIGNED_NOT_YET_EXECUTED";

/** A schedule created without an explicit expiry lapses 30 minutes after it was created. */
export const SCHEDULE_LIFE_MS = 30 * 60_000;
