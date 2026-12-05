import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "./deps.js";

declare module "fastify" {
  interface FastifyRequest {
    /** The caller's IP: the one the web proxy forwarded when its secret matched, else the socket's. */
    clientIp: string;
  }
}

/** Sent by the web proxy (apps/web/app/api/[...path]/route.ts) with PROXY_SECRET. */
export const PROXY_HEADER = "x-alter-proxy";
/** The browser's IP as Vercel saw it; trusted only alongside a matching PROXY_HEADER. */
export const CLIENT_IP_HEADER = "x-alter-client-ip";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Constant-time comparison; hashing first makes the lengths equal. */
export const proxySecretMatches = (given: unknown, secret: string) =>
  typeof given === "string" && timingSafeEqual(digest(given), digest(secret));

const IP = /^[0-9a-fA-F:.]{2,45}$/;

export const proxySecretOf = (deps: AppDeps) => (deps.proxySecret !== undefined ? deps.proxySecret : process.env.PROXY_SECRET) || "";

/** With PROXY_SECRET set, every route but /health answers only the web proxy. Unset, local development works as before. */
export function registerProxyGuard(app: FastifyInstance, deps: AppDeps): void {
  const secret = proxySecretOf(deps);
  if (!secret && process.env.NODE_ENV === "production") {
    console.warn("PROXY_SECRET is not set: the api answers anyone who can reach it, and rate limits key on the proxy's IP.");
  }
  app.decorateRequest("clientIp", "");
  app.addHook("onRequest", async (req, reply) => {
    req.clientIp = req.ip;
    if (!secret) return;
    if (!proxySecretMatches(req.headers[PROXY_HEADER], secret)) {
      if (req.url === "/health" || req.url.startsWith("/health?")) return;
      return reply.status(403).send({ error: "This API answers only the Alter dashboard." });
    }
    const forwarded = req.headers[CLIENT_IP_HEADER];
    if (typeof forwarded === "string" && IP.test(forwarded)) req.clientIp = forwarded;
  });
}
