import type { FastifyPluginAsync } from "fastify";
import { notImplemented } from "./not-implemented.js";

// Read-only on purpose: decisions are append-only and written by the worker.
export const decisionRoutes: FastifyPluginAsync = async (app) => {
  app.get("/decisions", async (_req, reply) => notImplemented(reply));
};
