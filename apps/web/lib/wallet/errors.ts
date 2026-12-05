import { NOT_CONFIGURED } from "./config";
import { revertReason } from "./revert";

const STATUS_WORDS: Record<string, string> = {
  CONTRACT_REVERT_EXECUTED: "The vault refused the call.",
  INSUFFICIENT_PAYER_BALANCE: "Your account does not have enough HBAR to pay the fee.",
  INSUFFICIENT_GAS: "The call ran out of gas.",
  INVALID_SIGNATURE: "The signature was not accepted.",
  NO_NEW_VALID_SIGNATURES: "This schedule already has your signature.",
  INVALID_SCHEDULE_ID: "That scheduled transaction no longer exists.",
  SCHEDULE_ALREADY_EXECUTED: "That scheduled transaction already ran.",
  SCHEDULE_ALREADY_DELETED: "That scheduled transaction was deleted.",
};

/** One line of plain words for the tray's reserved error line. A vault revert adds its reason when known. */
export function plainWalletError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const status = (err as { status?: { toString(): string } } | null)?.status?.toString();
  const code = status && STATUS_WORDS[status] ? status : Object.keys(STATUS_WORDS).find((c) => raw.includes(c));
  if (code === "CONTRACT_REVERT_EXECUTED") {
    const reason = revertReason((err as { revert?: string | null } | null)?.revert, raw);
    return reason ? `${STATUS_WORDS[code]} ${reason}` : STATUS_WORDS[code];
  }
  if (code) return STATUS_WORDS[code]!;
  if (/User rejected pairing/i.test(raw)) return "The wallet window closed before you approved.";
  if (/reject|denied|declin|cancel/i.test(raw)) return "You declined in your wallet.";
  if (/Project ID/i.test(raw)) return NOT_CONFIGURED;
  if (/Signer (is )?not found|no active session|Session no longer exists|session.*expired/i.test(raw)) {
    return "Your wallet session ended. Connect again.";
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) return "Alter could not be reached. Check your connection.";
  return raw.split("\n")[0] || "Something went wrong in the wallet.";
}

/** The ID of the transaction an error came from, when it reached Hedera. */
export function txIdOf(err: unknown): string | undefined {
  const id = (err as { txId?: unknown } | null)?.txId;
  return typeof id === "string" && id ? id : undefined;
}
