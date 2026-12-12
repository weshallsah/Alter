import { isRevert, revertReason } from "./revert";

/** One line of plain words for the tray's reserved error line. A vault revert adds its reason when known. */
export function plainWalletError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (isRevert(err)) {
    const reason = revertReason((err as { revert?: string | null } | null)?.revert, raw);
    return reason ? `The vault refused the call. ${reason}` : "The vault refused the call.";
  }
  if (/insufficient funds|exceeds the balance|InsufficientFunds/i.test(raw)) return "Your account does not have enough ETH to pay the fee.";
  if (/gas (limit|required) exceeded|out of gas/i.test(raw)) return "The call ran out of gas.";
  if (/not been authorized|unauthorized/i.test(raw)) return "Your wallet has not authorized Alter for this account. Open the wallet, connect this site, select the account you signed in with, then try again.";
  if (/user rejected|rejected|denied|declin|cancel/i.test(raw)) return "You declined in your wallet.";
  if (/no active session|Session no longer exists|session.*expired|call connect\(\) before|session.*(disconnected|deleted)/i.test(raw)) return "Your wallet session ended. Connect again.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) return "Alter could not be reached. Check your connection.";
  return raw.split("\n")[0] || "Something went wrong in the wallet.";
}

/** The hash of the transaction an error came from, when it reached Base Sepolia. */
export function txIdOf(err: unknown): string | undefined {
  const id = (err as { txId?: unknown } | null)?.txId;
  return typeof id === "string" && id ? id : undefined;
}
