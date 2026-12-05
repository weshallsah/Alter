import {
  getAccount,
  getToken,
  getVaultAllowlist,
  hashscanAccount,
  hashscanContract,
  isTokenAllowed,
  readWallet,
  type Address,
} from "@alter/chain";
import { safeTokenSymbol } from "@alter/core";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
const hbar = (tinybar: bigint) => Number(tinybar) / 1e8;

export interface Party {
  address: Address;
  /** Hedera account ID of the address, when the mirror node knows it. */
  accountId: string | null;
  url: string | null;
}

/**
 * The agent's smart wallet (AlterVault) as the chain sees it. Every field is read from
 * the contract (through the mirror node's contract call) or from the mirror node; none
 * comes from the database.
 */
export interface VaultView {
  vaultId: string;
  address: Address;
  url: string;
  owner: Party;
  /** Null when the owner has revoked the agent (agent = address(0)). */
  agent: (Party & { isWorkerAgent: boolean }) | null;
  balanceHbar: number;
  tokens: { tokenId: string; symbol: string; amount: number }[];
  perTradeLimit: number;
  dailyCap: number;
  spentToday: number;
  remainingToday: number;
  /** Tokens the contract lets the agent buy, rebuilt from TokenAllowedSet events and checked against allowedToken(). */
  allowlist: { tokenId: string; symbol: string }[];
  paused: boolean;
}

/** An agent address as shown: null for the zero address (revoked). */
export function agentParty(address: Address, accountId: string | null, workerAgentId: string | undefined) {
  if (address.toLowerCase() === ZERO_ADDRESS) return null;
  return {
    address,
    accountId,
    url: accountId ? hashscanAccount(accountId) : null,
    isWorkerAgent: Boolean(workerAgentId) && accountId === workerAgentId,
  };
}

const accountIdOf = (address: Address) =>
  getAccount(address)
    .then((a) => a.account)
    .catch(() => null);

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => safeTokenSymbol(t.symbol, tokenId))
    .catch(() => tokenId);

export async function readVaultView(wallet: Address, workerAgentId = process.env.AGENT_ACCOUNT_ID): Promise<VaultView> {
  const [w, candidates] = await Promise.all([readWallet(wallet), getVaultAllowlist(wallet)]);
  const [ownerId, agentId, tokens, allowlist] = await Promise.all([
    accountIdOf(w.owner),
    w.agent.toLowerCase() === ZERO_ADDRESS ? Promise.resolve(null) : accountIdOf(w.agent),
    Promise.all(
      w.tokens.map(async (t) => {
        const info = await getToken(t.tokenId);
        return { tokenId: t.tokenId, symbol: safeTokenSymbol(info.symbol, t.tokenId), amount: Number(t.balance) / 10 ** info.decimals };
      }),
    ),
    // The events say which tokens were ever allowed; allowedToken() confirms each one now.
    Promise.all(
      candidates.map(async (tokenId) => {
        if (!/^0\.0\.\d+$/.test(tokenId)) return null;
        const info = await getToken(tokenId);
        return (await isTokenAllowed(wallet, info.address)) ? { tokenId, symbol: await symbolOf(tokenId) } : null;
      }),
    ).then((list) => list.filter((t): t is { tokenId: string; symbol: string } => t !== null)),
  ]);
  return {
    vaultId: w.contractId,
    address: w.address,
    url: hashscanContract(w.contractId),
    owner: { address: w.owner, accountId: ownerId, url: ownerId ? hashscanAccount(ownerId) : null },
    agent: agentParty(w.agent, agentId, workerAgentId),
    balanceHbar: hbar(w.balance),
    tokens,
    perTradeLimit: hbar(w.perTradeLimit),
    dailyCap: hbar(w.dailyCap),
    spentToday: hbar(w.spentToday),
    remainingToday: Math.max(0, hbar(w.dailyCap) - hbar(w.spentToday)),
    allowlist,
    paused: w.paused,
  };
}
