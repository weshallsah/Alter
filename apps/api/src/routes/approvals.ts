import { ApprovalInputSchema } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { notImplemented } from "./not-implemented.js";

const ApprovalParamsSchema = z.object({ intentId: z.uuid() });

// Scaffold only: bodies are validated, handlers are not built yet.
export const approvalRoutes: FastifyPluginAsync = async (app) => {
  /** Intents waiting for the owner's answer. */
  app.get("/approvals", async (_req, reply) => notImplemented(reply));

  /** Approve or reject an intent whose verdict was "ask". */
  app.post("/approvals/:intentId", async (req, reply) => {
    ApprovalParamsSchema.parse(req.params);
    ApprovalInputSchema.parse(req.body);
    return notImplemented(reply);
  });
};
