import { WALLETCONNECT_ID, type WalletOption } from "./discovery";
import { WC_MISSING } from "./walletconnect-provider";

export interface Choice {
  id: string;
  name: string;
  note: string;
  icon?: string;
  /** Why this entry cannot be picked, when it cannot. */
  disabled?: string;
}

/** The wallet picker: every wallet found in the browser (no preferred brand), then WalletConnect, disabled with a reason when the build has no project id. */
export function buildChoices(found: Pick<WalletOption, "id" | "name" | "icon">[], projectId: string): Choice[] {
  const wc: Choice = projectId
    ? { id: WALLETCONNECT_ID, name: "WalletConnect", note: "Any other wallet, QR code or mobile" }
    : { id: WALLETCONNECT_ID, name: "WalletConnect", note: WC_MISSING, disabled: WC_MISSING };
  return [...found.map((w) => ({ id: w.id, name: w.name, note: "In this browser", icon: w.icon })), wc];
}
