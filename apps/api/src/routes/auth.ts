import { randomBytes } from "node:crypto";
import { MirrorError, publicKeyFromMirror, UnsupportedKeyError, verifyMessageSignature } from "@alter/chain";
import { AuthNonceInputSchema, AuthVerifyInputSchema, signInMessage } from "@alter/core";
import { schema } from "@alter/db";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { ipKey, limited } from "../rate-limit.js";
import { clearSessionCookie, hashSessionId, sessionIdOf, startSession, sweepAuthRows } from "../session.js";
import { findVault, presentVault } from "../vaults.js";

const { authNonces, sessions } = schema;
const NONCE_MS = 5 * 60_000;

export const authRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const configured = deps.appOrigin || process.env.APP_ORIGIN;
  if (!configured && process.env.NODE_ENV === "production") throw new Error("APP_ORIGIN is not set; sign-in messages would name localhost.");
  const origin = new URL(configured || "http://localhost:3000").origin;
  const requireSecret = () => {
    if (!deps.sessionSecret || deps.sessionSecret.length < 32) {
      throw new HttpError(503, "Sign-in needs SESSION_SECRET (32+ characters) on the server.");
    }
  };

  // Keyed on the browser's IP the web proxy forwards (proxy.ts), never on the account the caller names.
  app.post("/auth/nonce", limited(deps, "nonce", ipKey), async (req) => {
    const { accountId } = AuthNonceInputSchema.parse(req.body);
    requireSecret();
    const db = requireDb(deps);
    // No nonce rows for accounts that do not exist.
    try {
      await chainOf(deps).accountIdentity(accountId);
    } catch (err) {
      if (err instanceof MirrorError && err.status === 404) throw new HttpError(404, `Account ${accountId} was not found on Hedera testnet.`);
      app.log.warn(err);
      throw new HttpError(502, "Could not reach the Hedera mirror node to check your account. Try again.");
    }
    const nonce = randomBytes(16).toString("hex");
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + NONCE_MS);
    await sweepAuthRows(db);
    await db.insert(authNonces).values({ nonce, accountId, issuedAt, expiresAt });
    return { nonce, message: signInMessage(accountId, nonce, { origin, issuedAt, expiresAt }) };
  });

  app.post("/auth/verify", async (req, reply) => {
    const { accountId, nonce, signatureMap } = AuthVerifyInputSchema.parse(req.body);
    requireSecret();
    const db = requireDb(deps);
    // Single use: the nonce is spent whether or not the signature checks out.
    const [spent] = await db
      .update(authNonces)
      .set({ usedAt: new Date() })
      .where(
        and(eq(authNonces.nonce, nonce), eq(authNonces.accountId, accountId), isNull(authNonces.usedAt), gt(authNonces.expiresAt, new Date())),
      )
      .returning({ issuedAt: authNonces.issuedAt, expiresAt: authNonces.expiresAt });
    if (!spent) throw new HttpError(401, "This sign-in request has expired or was already used. Start again.");

    let identity;
    try {
      identity = await chainOf(deps).accountIdentity(accountId);
    } catch (err) {
      if (err instanceof MirrorError && err.status === 404) throw new HttpError(401, `Account ${accountId} was not found on Hedera testnet.`);
      app.log.warn(err);
      throw new HttpError(502, "Could not read your account's key from the Hedera mirror node. Try again.");
    }
    let ok: boolean;
    try {
      // The signature must cover exactly the message this server issued for the nonce.
      const message = signInMessage(accountId, nonce, { origin, issuedAt: spent.issuedAt, expiresAt: spent.expiresAt });
      ok = verifyMessageSignature(message, signatureMap, publicKeyFromMirror(identity.key));
    } catch (err) {
      if (err instanceof UnsupportedKeyError) throw new HttpError(401, `Account ${accountId} cannot sign in: ${err.message}.`);
      throw err;
    }
    if (!ok) throw new HttpError(401, `The signature does not match the key of account ${accountId}.`);

    // The session is the account as the mirror node names it, never the client's spelling.
    const owner = identity.accountId;
    await startSession(deps, db, reply, owner);
    const vault = await findVault(db, owner);
    return { accountId: owner, vault: vault ? presentVault(vault) : null };
  });

  app.post("/auth/logout", async (req, reply) => {
    requireAccount(deps, req);
    const id = sessionIdOf(deps, req.headers.cookie);
    if (id) await requireDb(deps).delete(sessions).where(eq(sessions.id, hashSessionId(id)));
    clearSessionCookie(deps, reply);
    return { ok: true };
  });
};
