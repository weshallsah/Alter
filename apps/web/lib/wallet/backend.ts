/** "any" (the saved choice, else the best browser wallet), "walletconnect", or the id of a wallet found in the browser. */
export type Preferred = string;

/** What the provider needs from a signer. The wallet backend (injected or WalletConnect provider) is the only implementation. */
export interface WalletBackend {
  /** The account (lowercase 0x address) the wallet already shares with this site (no prompt), or null. */
  restore(): Promise<string | null>;
  /** Asks the wallet for an account, then moves it to Base Sepolia (refuses any other chain). */
  connect(preferred: Preferred): Promise<string>;
  disconnect(): Promise<void>;
  /** EIP-191 personal_sign of `message`; returns the 0x hex signature. Checks the chain first. */
  signMessage(account: string, message: string): Promise<string>;
  /** Sends one vault call from `account` to Base Sepolia, waits for the receipt, returns the transaction hash. Throws (with `txId` and `revert`) on a revert. Checks the chain first. */
  execute(account: string, tx: SendableTx): Promise<string>;
  /** Deploys a new AlterVault owned by `account`, waits for the receipt. Checks the chain first. */
  deploy(account: string, args: VaultDeployArgs): Promise<{ address: `0x${string}`; txHash: `0x${string}` }>;
}

/** Constructor arguments for a vault; the owner is always the connected account. */
export interface VaultDeployArgs {
  agent: `0x${string}`;
  router: `0x${string}`;
  weth: `0x${string}`;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

/** An owner call the wallet signs: a contract call, or an ERC-20 transfer into the vault. Built (and checked) by transactions.ts. */
export interface SendableTx {
  to: `0x${string}`;
  data: `0x${string}`;
  /** Wei sent with the call. */
  value: bigint;
  gas: bigint;
}
