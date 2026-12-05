import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { assertNoDevSigner } from "./lib/wallet/build-guard";

const nextConfig: NextConfig = {
  devIndicators: false,
};

export default function config(phase: string): NextConfig {
  assertNoDevSigner(phase, process.env);
  // Without it the /api proxy would forward to a localhost default in production.
  if (phase === PHASE_PRODUCTION_BUILD && !process.env.API_URL) {
    throw new Error("API_URL is not set. A production build needs the api's URL (see docs/app/deploy.md).");
  }
  return nextConfig;
}
