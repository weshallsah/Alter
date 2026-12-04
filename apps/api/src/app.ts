import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { approvalRoutes } from "./routes/approvals.js";
import { cardRoutes } from "./routes/cards.js";
import { charterRoutes } from "./routes/charter.js";
import { decisionRoutes } from "./routes/decisions.js";
import { healthRoutes } from "./routes/health.js";

export interface AppDeps {
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
  logger?: boolean;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  // Route handlers validate with `schema.parse(...)`; a ZodError becomes a 400.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.status(400).send({ error: "validation_error", issues: err.issues });
    }
    return reply.send(err);
  });

  app.register(healthRoutes, { checkDb: deps.checkDb });
  app.register(charterRoutes);
  app.register(cardRoutes);
  app.register(decisionRoutes);
  app.register(approvalRoutes);

  return app;
}
