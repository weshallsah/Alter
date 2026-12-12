import { assertBaseSepolia } from "@alter/chain";
import type { Db } from "@alter/db";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { vaultEnvWarnings } from "./chain.js";
import { HttpError, type AppDeps } from "./deps.js";
import { activityRoutes } from "./routes/activity.js";
import { agentEventRoutes } from "./routes/agent-events.js";
import { approvalRoutes } from "./routes/approvals.js";
import { authRoutes } from "./routes/auth.js";
import { cardRoutes } from "./routes/cards.js";
import { charterRoutes } from "./routes/charter.js";
import { tradeRoutes } from "./routes/trade.js";
import { chatRoutes } from "./routes/chat.js";
import { decisionRoutes } from "./routes/decisions.js";
import { habitRoutes } from "./routes/habits.js";
import { suggestionRoutes } from "./routes/suggestions.js";
import { coachRoutes } from "./routes/coach.js";
import { healthRoutes } from "./routes/health.js";
import { demoTokenRoutes } from "./routes/demo-tokens.js";
import { stockRoutes } from "./routes/stocks.js";
import { referencePriceRoutes } from "./routes/reference-prices.js";
import { statusRoutes } from "./routes/status.js";
import { vaultRoutes } from "./routes/vault.js";
import { walletRoutes } from "./routes/wallet.js";
import { registerProxyGuard } from "./proxy.js";
import { registerRateLimit } from "./rate-limit.js";
import { registerSession } from "./session.js";

export type { AppDeps, Db };

export function buildApp(deps: AppDeps): FastifyInstance {
  assertBaseSepolia(); // the api only ever talks to Base Sepolia (84532); any other BASE_CHAIN_ID stops it at boot
  const app = Fastify({ logger: deps.logger ?? false });
  for (const warning of vaultEnvWarnings()) console.warn(warning);

  // Route handlers validate with `schema.parse(...)`; a ZodError becomes a 400.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.status(400).send({ error: "validation_error", issues: err.issues });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.message });
    }
    app.log.error(err);
    // Internals stay in the log; the user gets a plain message.
    return reply.status(500).send({ error: "Something went wrong on the server. See the API log." });
  });

  // Before the session lookup: a caller without the proxy secret never reaches the database.
  registerProxyGuard(app, deps);
  registerSession(app, deps);
  registerRateLimit(app, deps);

  app.register(healthRoutes, { checkDb: deps.checkDb });
  app.register(referencePriceRoutes, deps);
  app.register(demoTokenRoutes, deps);
  app.register(stockRoutes, deps);
  app.register(authRoutes, deps);
  app.register(vaultRoutes, deps);
  app.register(statusRoutes, deps);
  app.register(charterRoutes, deps);
  app.register(tradeRoutes, deps);
  app.register(cardRoutes, deps);
  app.register(habitRoutes, deps);
  app.register(suggestionRoutes, deps);
  app.register(coachRoutes, deps);
  app.register(decisionRoutes, deps);
  app.register(approvalRoutes, deps);
  app.register(walletRoutes, deps);
  app.register(activityRoutes, deps);
  app.register(agentEventRoutes, deps);
  app.register(chatRoutes, deps);

  return app;
}
