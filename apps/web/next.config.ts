import type { NextConfig } from "next";
import { assertNoDevSigner } from "./lib/wallet/build-guard";

const nextConfig: NextConfig = {
  devIndicators: false,
};

export default function config(phase: string): NextConfig {
  assertNoDevSigner(phase, process.env);
  return nextConfig;
}
