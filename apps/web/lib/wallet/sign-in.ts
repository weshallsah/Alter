import { isSignInMessageFor, type SignInSite } from "@alter/core";
import type { Me } from "../types";

export interface SignInRequest {
  accountId: string;
  nonce: string;
  /** The exact text the wallet signs; shown in the tray before signing. */
  message: string;
}

export interface SignInDeps {
  post: <T>(path: string, body: unknown) => Promise<T>;
  get: <T>(path: string) => Promise<T>;
  /** EIP-191 personal_sign: returns the 0x hex signature. */
  signMessage: (accountId: string, message: string) => Promise<string>;
  /** The page the wallet is asked from. Defaults to `location`. */
  site?: SignInSite;
  now?: () => Date;
}

const currentSite = (): SignInSite | undefined =>
  typeof location === "undefined" ? undefined : { host: location.host, origin: location.origin };

export async function requestSignIn(
  post: SignInDeps["post"],
  accountId: string,
  site: SignInSite | undefined = currentSite(),
  now: () => Date = () => new Date(),
): Promise<SignInRequest> {
  if (!site) throw new Error("Sign-in runs in the browser only.");
  const { nonce, message } = await post<{ nonce: string; message: string }>("/auth/nonce", { accountId });
  // Never sign anything but the sign-in text for this account, nonce and page, still valid by this browser's clock.
  if (!isSignInMessageFor(message, accountId, nonce, site, now())) {
    throw new Error("The server asked to sign an unexpected message, so Alter did not send it to your wallet.");
  }
  return { accountId, nonce, message };
}

/** nonce -> wallet signs -> api verifies and sets the session cookie -> /me. */
export async function signInSequence(deps: SignInDeps, accountId: string, prepared?: SignInRequest): Promise<Me> {
  const req = prepared && prepared.accountId === accountId ? prepared : await requestSignIn(deps.post, accountId, deps.site ?? currentSite(), deps.now);
  const signature = await deps.signMessage(accountId, req.message);
  await deps.post("/auth/verify", { accountId, nonce: req.nonce, signature });
  return deps.get<Me>("/me");
}
