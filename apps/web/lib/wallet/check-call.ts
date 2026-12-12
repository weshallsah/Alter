import { CallSchema } from "@alter/core";
import type { Call } from "../types";

type VaultIds = string | null | undefined | readonly (string | null | undefined)[];

/**
 * What the wallet may sign: a well-formed AlterVault owner call on one of the expected vaults, nothing else.
 * More than one vault is expected only while the owner moves funds from an old vault into a new one.
 */
export function checkCall(input: unknown, vaultIds: VaultIds): Call {
  const parsed = CallSchema.safeParse(input);
  if (!parsed.success) {
    // Name what failed (say, a gas limit above this page's cap after the api was updated) so it can be fixed.
    const issue = parsed.error.issues[0];
    const why = issue ? ` (${issue.path.join(".") || "call"}: ${issue.message.replace(/\.$/, "")})` : "";
    throw new Error(`Alter sent a call it can't show you plainly, so nothing was signed${why}. If Alter was just updated, reload the page.`);
  }
  const ids = (typeof vaultIds === "string" || vaultIds == null ? [vaultIds] : vaultIds).filter((x): x is string => Boolean(x));
  if (!ids.length) throw new Error("Your vault isn't ready yet, so nothing was signed.");
  if (!ids.some((id) => id.toLowerCase() === parsed.data.contractId.toLowerCase())) {
    throw new Error(`This call is for ${parsed.data.contractId}, not your vault ${ids[0]}, so it wasn't signed.`);
  }
  return parsed.data;
}
