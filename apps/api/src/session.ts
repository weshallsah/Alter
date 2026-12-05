import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { schema, type Db } from "@alter/db";
import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AppDeps } from "./deps.js";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in Hedera account, resolved from the session cookie. */
    account: string | null;
  }
}

export const SESSION_COOKIE = "alter_session";
export const SESSION_DAYS = 7;
const { sessions } = schema;

const mac = (secret: string, id: string) => createHmac("sha256", secret).update(id).digest("base64url");

export const signSessionId = (secret: string, id: string) => `${id}.${mac(secret, id)}`;

/** The session id inside a cookie value, or null when the HMAC does not match. */
export function verifySessionCookie(secret: string, value: string): string | null {
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const id = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1));
  const wanted = Buffer.from(mac(secret, id));
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? id : null;
}

export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

const cookieFlags = (deps: AppDeps) =>
  `Path=/; HttpOnly; SameSite=Lax${(deps.secureCookies ?? process.env.NODE_ENV === "production") ? "; Secure" : ""}`;

export async function startSession(deps: AppDeps, db: Db, reply: FastifyReply, accountId: string): Promise<void> {
  const id = randomBytes(32).toString("hex");
  await db.insert(sessions).values({ id, accountId, expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) });
  reply.header(
    "set-cookie",
    `${SESSION_COOKIE}=${signSessionId(deps.sessionSecret!, id)}; ${cookieFlags(deps)}; Max-Age=${SESSION_DAYS * 86_400}`,
  );
}

export function clearSessionCookie(deps: AppDeps, reply: FastifyReply): void {
  reply.header("set-cookie", `${SESSION_COOKIE}=; ${cookieFlags(deps)}; Max-Age=0`);
}

/** The session id of the request's cookie, when its HMAC is valid. */
export function sessionIdOf(deps: AppDeps, cookieHeader: string | undefined): string | null {
  const value = readCookie(cookieHeader, SESSION_COOKIE);
  return value && deps.sessionSecret ? verifySessionCookie(deps.sessionSecret, value) : null;
}

/** Resolves `req.account` for every route from the `alter_session` cookie. */
export function registerSession(app: FastifyInstance, deps: AppDeps): void {
  app.decorateRequest("account", null);
  app.addHook("onRequest", async (req) => {
    req.account = null;
    const id = sessionIdOf(deps, req.headers.cookie);
    if (!id || !deps.db) return;
    const [row] = await deps.db
      .select({ accountId: sessions.accountId })
      .from(sessions)
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())));
    req.account = row?.accountId ?? null;
  });
}
