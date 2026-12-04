import type { FastifyPluginAsync } from "fastify";

export const healthRoutes: FastifyPluginAsync<{ checkDb: () => Promise<boolean> }> = async (app, opts) => {
  app.get("/health", async (_req, reply) => {
    const dbUp = await opts.checkDb();
    if (!dbUp) return reply.status(503).send({ status: "degraded", db: "down" });
    return { status: "ok", db: "up" };
  });
};
