import { CharterInputSchema } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { notImplemented } from "./not-implemented.js";

// Scaffold only: bodies are validated, handlers are not built yet.
export const charterRoutes: FastifyPluginAsync = async (app) => {
  /** Current charter. */
  app.get("/charter", async (_req, reply) => notImplemented(reply));

  /** Save a new charter version. */
  app.put("/charter", async (req, reply) => {
    CharterInputSchema.parse(req.body);
    return notImplemented(reply);
  });
};
