export type FirstMoment = "vault" | "card" | "trade";

const key = (account: string, moment: FirstMoment) => `alter.first.${moment}:${account}`;

/** True the first time this account reaches `moment` on this device, and marks it; false ever after. */
export function claimFirst(account: string | null | undefined, moment: FirstMoment): boolean {
  if (!account) return false;
  try {
    if (localStorage.getItem(key(account, moment))) return false;
    localStorage.setItem(key(account, moment), new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}
