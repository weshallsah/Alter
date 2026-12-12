import { isAddress, verifyMessage } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "./env.js";

/**
 * Whether `signature` (EIP-191 personal_sign, 0x hex) is `address`'s signature over `message`. EOA wallets only:
 * the signer is recovered locally, with no key lookup and no network. Any malformed input is false, never a throw.
 */
export async function verifyMessageSignature(message: string, signature: string, address: string): Promise<boolean> {
  if (!isAddress(address, { strict: false }) || !/^0x[0-9a-fA-F]+$/.test(signature)) return false;
  try {
    return await verifyMessage({ address: address as Address, message, signature: signature as `0x${string}` });
  } catch {
    return false;
  }
}

/** What a wallet returns for personal_sign, made with a local private key (tests and the dev signer). */
export async function signMessageAsWallet(privateKey: `0x${string}`, message: string): Promise<`0x${string}`> {
  return privateKeyToAccount(privateKey).signMessage({ message });
}

export interface AccountIdentity {
  /** The account: its lowercase address (the field name is kept to limit churn). */
  accountId: Address;
  evmAddress: Address;
}

/** An address as the identity the api stores: lowercase, in both fields. */
export function identityOf(address: string): AccountIdentity {
  if (!isAddress(address, { strict: false })) throw new Error(`"${address}" is not an EVM address`);
  const a = address.toLowerCase() as Address;
  return { accountId: a, evmAddress: a };
}
