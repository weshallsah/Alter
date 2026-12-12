import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";

export interface DemoToken {
  symbol: string;
  name: string;
  address: string;
}

/** The test tokens Alter deployed, from docs/base/deployed.json (public addresses only; written by scripts/base-deploy.ts). */
export function readDemoTokens(file = process.env.DEMO_TOKENS_FILE || resolve(process.cwd(), "docs/base/deployed.json")): DemoToken[] {
  try {
    const json = JSON.parse(readFileSync(file, "utf8")) as { tokens?: Array<{ symbol?: unknown; name?: unknown; address?: unknown }> };
    return (json.tokens ?? [])
      .filter((t) => typeof t.symbol === "string" && typeof t.address === "string" && /^0x[0-9a-fA-F]{40}$/.test(t.address))
      .map((t) => ({ symbol: t.symbol as string, name: typeof t.name === "string" ? t.name : (t.symbol as string), address: (t.address as string).toLowerCase() }));
  } catch {
    return [];
  }
}

/** GET /demo-tokens: the tokens the app offers so nobody has to look up an address. Empty until the test tokens are deployed. */
export const demoTokenRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/demo-tokens", async () => ({ tokens: deps.demoTokens ? deps.demoTokens() : readDemoTokens() }));
};
