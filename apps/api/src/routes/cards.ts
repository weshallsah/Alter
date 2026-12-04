import { CardInputSchema, CardStatusUpdateSchema } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { notImplemented } from "./not-implemented.js";

const CardParamsSchema = z.object({ id: z.uuid() });

// Scaffold only: bodies are validated, handlers are not built yet.
export const cardRoutes: FastifyPluginAsync = async (app) => {
  app.get("/cards", async (_req, reply) => notImplemented(reply));

  /** Create a card (starts as a draft). */
  app.post("/cards", async (req, reply) => {
    CardInputSchema.parse(req.body);
    return notImplemented(reply);
  });

  /** Arm, pause or return a card to draft. */
  app.patch("/cards/:id/status", async (req, reply) => {
    CardParamsSchema.parse(req.params);
    CardStatusUpdateSchema.parse(req.body);
    return notImplemented(reply);
  });
};
