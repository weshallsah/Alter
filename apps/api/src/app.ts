import type { Db } from "@alter/db";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, type AppDeps } from "./deps.js";
import { approvalRoutes } from "./routes/approvals.js";
import { cardRoutes } from "./routes/cards.js";
import { charterRoutes } from "./routes/charter.js";
import { configRoutes } from "./routes/config.js";
import { decisionRoutes } from "./routes/decisions.js";
import { habitRoutes } from "./routes/habits.js";
import { healthRoutes } from "./routes/health.js";
import { metricsRoutes } from "./routes/metrics.js";
import { proposalRoutes } from "./routes/proposals.js";
import { chatRoutes } from "./routes/chat.js";
import { statusRoutes } from "./routes/status.js";
import { walletRoutes } from "./routes/wallet.js";

export type { AppDeps, Db };

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  // Route handlers validate with `schema.parse(...)`; a ZodError becomes a 400.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.status(400).send({ error: "validation_error", issues: err.issues });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.message });
    }
    app.log.error(err);
    // Internals stay in the log; the owner gets a plain message.
    return reply.status(500).send({ error: "Something went wrong on the server. See the API log." });
  });

  app.register(healthRoutes, { checkDb: deps.checkDb });
  app.register(statusRoutes, deps);
  app.register(configRoutes, deps);
  app.register(charterRoutes, deps);
  app.register(cardRoutes, deps);
  app.register(habitRoutes, deps);
  app.register(decisionRoutes, deps);
  app.register(approvalRoutes, deps);
  app.register(walletRoutes, deps);
  app.register(metricsRoutes, deps);
  app.register(proposalRoutes, deps);
  app.register(chatRoutes, deps);

  return app;
}
