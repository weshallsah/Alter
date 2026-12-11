export type Preferred = "any";

/** What the provider needs from a signer. The WalletConnect backend and the dev signer both implement it. */
export interface WalletBackend {
  /** The account (lowercase 0x address) of a session that survived a reload, or null. */
  restore(): Promise<string | null>;
  connect(preferred: Preferred): Promise<string>;
  disconnect(): Promise<void>;
  /** EIP-191 personal_sign of `message`; returns the 0x hex signature. */
  signMessage(account: string, message: string): Promise<string>;
  /** Sends one vault call from `account` to Base Sepolia, waits for the receipt, returns the transaction hash. Throws (with `txId` and `revert`) on a revert. */
  execute(account: string, tx: SendableTx): Promise<string>;
}

/** An owner call the wallet signs: a contract call, or an ERC-20 transfer into the vault. Built (and checked) by transactions.ts. */
export interface SendableTx {
  to: `0x${string}`;
  data: `0x${string}`;
  /** Wei sent with the call. */
  value: bigint;
  gas: bigint;
}
