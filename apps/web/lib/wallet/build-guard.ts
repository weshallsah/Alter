import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";

const DEV_SIGNER_ENV = ["NEXT_PUBLIC_DEV_SIGNER", "DEV_SIGNER_KEY", "DEV_SIGNER_ACCOUNT_ID"] as const;

/** Called from next.config: a production build or server must never carry the dev signer's flag, key or account. */
export function assertNoDevSigner(phase: string, env: Record<string, string | undefined>): void {
  if (phase !== PHASE_PRODUCTION_BUILD && phase !== PHASE_PRODUCTION_SERVER) return;
  const set = DEV_SIGNER_ENV.filter((name) => env[name]);
  if (set.length > 0) {
    const names = set.join(", ");
    throw new Error(`${names} ${set.length === 1 ? "is" : "are"} set. The dev signer is for local development only; unset ${set.length === 1 ? "it" : "them"} to build or run for production.`);
  }
}
