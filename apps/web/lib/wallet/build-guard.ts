import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";

/** Called from next.config: a production build or server must never carry the dev signer flag. */
export function assertNoDevSigner(phase: string, env: Record<string, string | undefined>): void {
  if (phase !== PHASE_PRODUCTION_BUILD && phase !== PHASE_PRODUCTION_SERVER) return;
  if (env.NEXT_PUBLIC_DEV_SIGNER) {
    throw new Error("NEXT_PUBLIC_DEV_SIGNER is set. The dev signer is for local development only; unset it to build or run for production.");
  }
}
