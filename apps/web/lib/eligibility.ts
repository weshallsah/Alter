// The eligibility confirmation: Alter is a Base Sepolia testnet app and is not for people in the U.S. or restricted places.
export const ELIGIBILITY_KEY = "alter.eligibility.v1";

/** True when this browser has already confirmed (a timestamp is stored). */
export function isEligibilityConfirmed(): boolean {
  try {
    return !!localStorage.getItem(ELIGIBILITY_KEY);
  } catch {
    return false;
  }
}

export function confirmEligibility(): void {
  try {
    localStorage.setItem(ELIGIBILITY_KEY, new Date().toISOString());
  } catch {
    /* storage blocked: the confirmation holds for this visit only */
  }
}
