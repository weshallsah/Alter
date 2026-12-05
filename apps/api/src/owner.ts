import type { Client } from "@hashgraph/sdk";
import {
  getToken,
  getVaultAllowlist,
  isTokenAllowed,
  makeClient,
  readWallet,
  sendWalletTx,
  signSchedule,
  type Address,
  type TxOutcome,
} from "@alter/chain";
import { safeTokenSymbol, type CharterInput } from "@alter/core";

// DEMO-ONLY SHORTCUT. Everything in this file signs with OWNER_KEY, held by the
// backend. In a real product the owner signs these in their own wallet and the
// backend never sees the key. This is the only file in the API that reads OWNER_KEY.

const toTinybar = (hbar: number) => BigInt(Math.round(hbar * 1e8));

export interface SyncStep {
  action: string;
  ok: boolean;
  txId: string;
  status: string;
  revert?: string;
}

export interface ApprovalExecution {
  /** "scheduled": the owner signed the agent's scheduled transaction. "direct": the backend sent ownerSwap itself. */
  path: "scheduled" | "direct";
  ok: boolean;
  /** Transaction ID or consensus timestamp of the swap, for HashScan. */
  txId: string | null;
  status: string;
}

export interface OwnerOps {
  wallet: Address;
  /**
   * Make the wallet contract's limits and allowlist match the Charter. The tokens
   * the vault allows today are read from its TokenAllowedSet events, not from the
   * database, so a token allowed outside Alter (or by a Charter that failed to save)
   * is still disallowed when the new Charter does not allow it.
   */
  syncCharter(next: CharterInput): Promise<SyncStep[]>;
  setPaused(paused: boolean): Promise<TxOutcome>;
  /** Give the agent key to another address, or take it away with the zero address. */
  setAgent(agent: Address): Promise<TxOutcome>;
  deposit(amountHbar: number): Promise<TxOutcome>;
  withdraw(amountHbar: number): Promise<TxOutcome>;
  approve(a: { scheduleId: string | null; tokenId: string; amountInHbar: number; minAmountOut: bigint }): Promise<ApprovalExecution>;
}

export function createOwnerOps(env: NodeJS.ProcessEnv = process.env): OwnerOps | null {
  const { OWNER_ACCOUNT_ID: ownerId, OWNER_KEY: ownerKey, SMART_WALLET_ADDRESS: walletAddress } = env;
  if (!ownerId || !ownerKey || !walletAddress) return null;
  const wallet = walletAddress as Address;
  let cached: Client | undefined;
  const client = () => (cached ??= makeClient(ownerId, ownerKey));
  const step = (action: string, o: TxOutcome): SyncStep => ({ action, ...o });

  return {
    wallet,

    async syncCharter(next) {
      const steps: SyncStep[] = [];
      const [state, onChainAllowed] = await Promise.all([readWallet(wallet), getVaultAllowlist(wallet)]);
      const perTrade = toTinybar(next.maxTradeAmount);
      const daily = toTinybar(next.dailyCapAmount);
      if (state.perTradeLimit !== perTrade || state.dailyCap !== daily) {
        steps.push(
          step(
            `set limits: ${next.maxTradeAmount} HBAR per trade, ${next.dailyCapAmount} HBAR per day`,
            await sendWalletTx(client(), wallet, "setLimits", [perTrade, daily]),
          ),
        );
      }
      // A token is allowed on-chain only if the Charter allows it and does not ban it.
      for (const tokenId of new Set([...next.allowedTokens, ...next.bannedTokens, ...onChainAllowed])) {
        const token = await getToken(tokenId);
        const wanted = next.allowedTokens.includes(tokenId) && !next.bannedTokens.includes(tokenId);
        if ((await isTokenAllowed(wallet, token.address)) === wanted) continue;
        steps.push(
          step(
            `${wanted ? "allow" : "disallow"} ${safeTokenSymbol(token.symbol, tokenId)} (${tokenId})`,
            // Allowing a token also associates the wallet with it, which costs more gas.
            await sendWalletTx(client(), wallet, "setTokenAllowed", [token.address, wanted], { gas: 1_000_000 }),
          ),
        );
      }
      return steps;
    },

    setPaused: (paused) => sendWalletTx(client(), wallet, "setPaused", [paused], { gas: 100_000 }),
    setAgent: (agent) => sendWalletTx(client(), wallet, "setAgent", [agent], { gas: 100_000 }),
    deposit: (amountHbar) =>
      sendWalletTx(client(), wallet, "deposit", [], { gas: 100_000, payableTinybar: toTinybar(amountHbar) }),
    withdraw: (amountHbar) => sendWalletTx(client(), wallet, "withdraw", [toTinybar(amountHbar)], { gas: 150_000 }),

    async approve(a) {
      if (a.scheduleId) {
        // Preferred path: the agent already scheduled ownerSwap; it runs when the owner signs.
        const signed = await signSchedule(client(), a.scheduleId);
        return {
          path: "scheduled",
          ok: signed.result === "SUCCESS",
          txId: signed.executedAt ?? signed.signTxId,
          status: signed.result ?? "SIGNED_NOT_YET_EXECUTED",
        };
      }
      // Fallback: no schedule exists, so the backend sends ownerSwap with the owner's key.
      const token = await getToken(a.tokenId);
      const tx = await sendWalletTx(client(), wallet, "ownerSwap", [token.address, toTinybar(a.amountInHbar), a.minAmountOut]);
      return { path: "direct", ok: tx.ok, txId: tx.txId, status: tx.revert ? `${tx.status}: ${tx.revert}` : tx.status };
    },
  };
}
