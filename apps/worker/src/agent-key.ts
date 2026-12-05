import { addressToId, idToAddress } from "@alter/chain";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Whether the vault's agent key is still this worker's account.
 * - ours: the vault's agent() is this worker's account; cards are evaluated.
 * - revoked: the owner called setAgent(0); no card is evaluated.
 * - other: the owner handed the key to another account; no card is evaluated.
 * - unknown: the vault's agent is an EVM alias and this worker's own alias could not be read yet
 *   (mirror node down). Cards are evaluated; the contract still rejects a swap from a non-agent.
 */
export type AgentKeyState =
  | { state: "ours" }
  | { state: "revoked"; message: string }
  | { state: "other"; agent: string; message: string }
  | { state: "unknown"; message: string };

export interface OwnAgent {
  /** AGENT_ACCOUNT_ID, 0.0.x. */
  accountId: string;
  /** The account's EVM alias from the mirror node (ECDSA accounts), or null when not read yet or there is none. */
  evmAddress: string | null;
}

/** Compare the vault's agent() with this worker's account. Pure: the caller reads both. */
export function agentKeyState(vaultAgent: string, own: OwnAgent): AgentKeyState {
  const agent = vaultAgent.toLowerCase();
  if (agent === ZERO_ADDRESS) {
    return {
      state: "revoked",
      message: "The owner revoked the agent's key on the vault (setAgent(0)). The agent evaluates no card until an agent is set again in the Wallet panel.",
    };
  }
  if (agent === idToAddress(own.accountId).toLowerCase() || (own.evmAddress !== null && agent === own.evmAddress.toLowerCase())) return { state: "ours" };
  const longZeroId = addressToId(agent);
  if (longZeroId !== null || own.evmAddress !== null) {
    const shown = longZeroId ?? vaultAgent;
    return {
      state: "other",
      agent: shown,
      message: `The vault's agent is now ${shown}, not this worker's account ${own.accountId}. The agent evaluates no card; set ${own.accountId} as the agent in the Wallet panel to let it trade again.`,
    };
  }
  return {
    state: "unknown",
    message: `Could not confirm that the vault's agent ${vaultAgent} is this worker's account ${own.accountId} (its EVM address was not read from the mirror node yet). The contract still rejects a swap from any other account.`,
  };
}
