import { CallSchema } from "@alter/core";
import type { Call } from "../types";

/** What the wallet may sign: a well-formed AlterVault owner call on the expected vault, nothing else. */
export function checkCall(input: unknown, vaultId: string | null | undefined): Call {
  const parsed = CallSchema.safeParse(input);
  if (!parsed.success) throw new Error("Alter sent a call it can't show you plainly, so nothing was signed.");
  if (!vaultId) throw new Error("Your vault isn't ready yet, so nothing was signed.");
  if (parsed.data.contractId !== vaultId) {
    throw new Error(`This call is for ${parsed.data.contractId}, not your vault ${vaultId}, so it wasn't signed.`);
  }
  return parsed.data;
}
