// The worker's own wordings for refusals that core's Charter checks don't make. Shared with the coach, which reads them
// back to tell a fee-allowance refusal (not the owner's doing) and a revoked key apart from the checks they are stored under.

/** A revoked agent is refused on the "paused" check, with this detail. */
export const REVOKED_DETAIL = "You revoked the agent's key on your vault, so it no longer trades or asks.";

/** Over the fee allowance: refused on the "daily_cap" check, with this explanation. */
export const GAS_CAP_EXPLANATION = "Refused. Alter has used up today's fee allowance for your vault, so it waits until tomorrow (UTC) to trade or ask again.";
