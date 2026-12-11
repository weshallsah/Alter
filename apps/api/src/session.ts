import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { schema, type Db } from "@alter/db";
import { and, eq, gt, inArray, isNotNull, lt, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AppDeps } from "./deps.js";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in wallet address (lowercase), resolved from the session cookie. */
    account: string | null;
  }
}

export const SESSION_DAYS = 7;
const { authNonces, sessions } = schema;
/** Rows removed per sweep, so a sign-in never waits on a big delete. */
const SWEEP_LIMIT = 200;

/** The database keeps only this hash; the raw id lives in the cookie alone. */
export const hashSessionId = (id: string) => createHash("sha256").update(id).digest("hex");

const secureCookies = (deps: AppDeps) =>
  deps.secureCookies ?? (process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production");

/** `__Host-alter_session` when the cookie is Secure (no Domain, Path=/), else `alter_session`. SESSION_COOKIE_NAME overrides. */
export function sessionCookieName(deps: AppDeps): string {
  const name = deps.sessionCookieName || process.env.SESSION_COOKIE_NAME || (secureCookies(deps) ? "__Host-alter_session" : "alter_session");
  if (name.startsWith("__Host-") && !secureCookies(deps)) throw new Error(`Cookie ${name} needs Secure: set COOKIE_SECURE=1.`);
  return name;
}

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

const cookieFlags = (deps: AppDeps) => `Path=/; HttpOnly; SameSite=Lax${secureCookies(deps) ? "; Secure" : ""}`;

export async function startSession(deps: AppDeps, db: Db, reply: FastifyReply, accountId: string): Promise<void> {
  const id = randomBytes(32).toString("hex");
  await db.insert(sessions).values({ id: hashSessionId(id), accountId, expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) });
  reply.header(
    "set-cookie",
    `${sessionCookieName(deps)}=${signSessionId(deps.sessionSecret!, id)}; ${cookieFlags(deps)}; Max-Age=${SESSION_DAYS * 86_400}`,
  );
}

export function clearSessionCookie(deps: AppDeps, reply: FastifyReply): void {
  reply.header("set-cookie", `${sessionCookieName(deps)}=; ${cookieFlags(deps)}; Max-Age=0`);
}

/** The raw session id of the request's cookie, when its HMAC is valid. */
export function sessionIdOf(deps: AppDeps, cookieHeader: string | undefined): string | null {
  const value = readCookie(cookieHeader, sessionCookieName(deps));
  return value && deps.sessionSecret ? verifySessionCookie(deps.sessionSecret, value) : null;
}

/** Delete a bounded batch of expired sessions and spent or expired nonces. */
export async function sweepAuthRows(db: Db): Promise<void> {
  const now = new Date();
  const oldSessions = db.select({ id: sessions.id }).from(sessions).where(lt(sessions.expiresAt, now)).limit(SWEEP_LIMIT);
  await db.delete(sessions).where(inArray(sessions.id, oldSessions));
  const oldNonces = db
    .select({ nonce: authNonces.nonce })
    .from(authNonces)
    .where(or(lt(authNonces.expiresAt, now), isNotNull(authNonces.usedAt)))
    .limit(SWEEP_LIMIT);
  await db.delete(authNonces).where(inArray(authNonces.nonce, oldNonces));
}

/** Resolves `req.account` for every route from the session cookie. */
export function registerSession(app: FastifyInstance, deps: AppDeps): void {
  app.decorateRequest("account", null);
  app.addHook("onRequest", async (req) => {
    req.account = null;
    const id = sessionIdOf(deps, req.headers.cookie);
    if (!id || !deps.db) return;
    const [row] = await deps.db
      .select({ accountId: sessions.accountId })
      .from(sessions)
      .where(and(eq(sessions.id, hashSessionId(id)), gt(sessions.expiresAt, new Date())));
    req.account = row?.accountId ?? null;
  });
}
