import type { AgentState, Charter, Decision, Intent } from "./schemas.js";

/**
 * Decide whether an intent may proceed under the charter.
 * Pure function: same inputs, same decision. Signature only for now.
 */
export function evaluate(_intent: Intent, _charter: Charter, _state: AgentState): Decision {
  throw new Error("not implemented");
}
