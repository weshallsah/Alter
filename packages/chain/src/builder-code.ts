// Base Builder Codes (ERC-8021): a suffix appended to the calldata of a transaction so Base can attribute it to the app.
// Kept free of node-only imports so the web app can import this file directly by relative path.
import { Attribution } from "ox/erc8021";
import type { Hex } from "viem";

/** A Builder Code looks like `bc_b7k3p9da`. Anything else is ignored rather than sent on chain. */
export const BUILDER_CODE_PATTERN = /^[A-Za-z0-9_-]{3,64}$/;

/** The ERC-8021 data suffix for a Builder Code, or undefined when the code is absent or malformed (nothing is then appended). Pure. */
export function builderDataSuffix(code?: string | null): Hex | undefined {
  const trimmed = code?.trim();
  if (!trimmed || !BUILDER_CODE_PATTERN.test(trimmed)) return undefined;
  return Attribution.toDataSuffix({ codes: [trimmed] });
}

/** The Builder Code carried by transaction input data, or undefined when it has none. Pure. */
export function readBuilderCode(inputData: string): string | undefined {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(inputData)) return undefined;
  try {
    const attribution = Attribution.fromData(inputData.toLowerCase() as Hex);
    return attribution?.codes?.[0] || undefined;
  } catch {
    return undefined;
  }
}
