import type { FastifyPluginAsync } from "fastify";
import { readAppConfig } from "../config.js";
import type { AppDeps } from "../deps.js";
import { vaultTokens } from "../tokens.js";

/**
 * What the dashboard needs to know about this deployment, all from config and the chain:
 * network, HashScan and mirror node links, the vault, demo mode, habit thresholds, and the
 * tokens the vault allows (symbol, name and decimals from the mirror node).
 */
export const configRoutes: FastifyPluginAsync<AppDeps> = async (app) => {
  app.get("/config", async () => {
    const config = readAppConfig();
    let tokens: Awaited<ReturnType<typeof vaultTokens>> = [];
    let tokensError: string | null = null;
    try {
      tokens = await vaultTokens();
    } catch (err) {
      app.log.warn(err);
      tokensError = `Could not read the vault's allowed tokens from the ${config.network} mirror node just now.`;
    }
    return { ...config, tokens, tokensError };
  });
};
