import { basescanAddress, weiToEth, unitsToToken, type Address } from "@alter/chain";
import { safeTokenSymbol } from "@alter/core";
import type { ChainOps } from "./chain.js";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

export interface Party {
  address: Address;
  url: string;
}

/**
 * A user's vault (AlterVault) as the chain sees it. Every field is read from the
 * contract or its events; none comes from the database.
 */
export interface VaultView {
  /** The vault's address (lowercase). */
  vaultId: string;
  address: Address;
  url: string;
  owner: Party;
  /** Null when the owner has revoked the agent (agent = address(0)). */
  agent: (Party & { isWorkerAgent: boolean }) | null;
  balanceEth: number;
  tokens: { tokenId: string; symbol: string; amount: number }[];
  perTradeLimit: number;
  dailyCap: number;
  spentToday: number;
  remainingToday: number;
  /** Tokens the contract lets the agent trade, rebuilt from TokenAllowedSet events and checked against allowedToken(). */
  allowlist: { tokenId: string; symbol: string }[];
  paused: boolean;
}

/** An agent address as shown: null for the zero address (revoked). */
export function agentParty(address: Address, workerAgent: string | undefined) {
  if (address.toLowerCase() === ZERO_ADDRESS) return null;
  const a = address.toLowerCase() as Address;
  return { address: a, url: basescanAddress(a), isWorkerAgent: Boolean(workerAgent) && a === workerAgent!.toLowerCase() };
}

type ViewOps = Pick<ChainOps, "readWallet" | "vaultAllowlist" | "getToken" | "isTokenAllowed">;

export async function readVaultView(chain: ViewOps, wallet: Address, workerAgent = process.env.AGENT_ADDRESS): Promise<VaultView> {
  const [w, candidates] = await Promise.all([chain.readWallet(wallet), chain.vaultAllowlist(wallet)]);
  const [tokens, allowlist] = await Promise.all([
    Promise.all(
      w.tokens.map(async (t) => {
        const info = await chain.getToken(t.tokenId);
        return { tokenId: t.tokenId, symbol: safeTokenSymbol(info.symbol, t.tokenId), amount: unitsToToken(t.balance, info.decimals) };
      }),
    ),
    // The events say which tokens were ever allowed; allowedToken() confirms each one now.
    Promise.all(
      candidates.map(async (tokenId) => {
        const info = await chain.getToken(tokenId);
        return (await chain.isTokenAllowed(wallet, info.address)) ? { tokenId, symbol: safeTokenSymbol(info.symbol, tokenId) } : null;
      }),
    ).then((list) => list.filter((t): t is { tokenId: string; symbol: string } => t !== null)),
  ]);
  return {
    vaultId: w.address,
    address: w.address,
    url: basescanAddress(w.address),
    owner: { address: w.owner.toLowerCase() as Address, url: basescanAddress(w.owner) },
    agent: agentParty(w.agent, workerAgent),
    balanceEth: weiToEth(w.balance),
    tokens,
    perTradeLimit: weiToEth(w.perTradeLimit),
    dailyCap: weiToEth(w.dailyCap),
    spentToday: weiToEth(w.spentToday),
    remainingToday: Math.max(0, weiToEth(w.dailyCap) - weiToEth(w.spentToday)),
    allowlist,
    paused: w.paused,
  };
}
