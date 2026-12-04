import type { FastifyReply } from "fastify";

/** Placeholder response for routes whose logic is not built yet. */
export function notImplemented(reply: FastifyReply) {
  return reply.status(501).send({ error: "not_implemented" });
}
