import type { FastifyPluginAsync } from "fastify";
import { requireAccount, type AppDeps } from "../deps.js";
import { clearStatusCache } from "./status.js";

// Pause, deposit, withdraw and revoke are signed in the browser; the api only forgets its cached view.
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.post("/wallet/refresh", async (req) => {
    clearStatusCache(requireAccount(deps, req));
    return { ok: true };
  });
};
