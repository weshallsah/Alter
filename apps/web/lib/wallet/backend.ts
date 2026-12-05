import type { Transaction } from "@hiero-ledger/sdk";

export type Preferred = "hashpack" | "any";

/** What the provider needs from a signer. WalletConnect and the dev signer both implement it. */
export interface WalletBackend {
  /** The account of a session that survived a reload, or null. */
  restore(): Promise<string | null>;
  connect(preferred: Preferred): Promise<string>;
  disconnect(): Promise<void>;
  /** base64 protobuf SignatureMap, exactly what hedera_signMessage returns. */
  signMessage(accountId: string, message: string): Promise<string>;
  /** Freeze with `accountId` as payer, sign, execute, wait for a SUCCESS receipt; returns the transaction ID. */
  execute(accountId: string, tx: Transaction): Promise<string>;
}
