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
  signMessage: (accountId: string, message: string) => Promise<string>;
}

export async function requestSignIn(post: SignInDeps["post"], accountId: string): Promise<SignInRequest> {
  const { nonce, message } = await post<{ nonce: string; message: string }>("/auth/nonce", { accountId });
  // Never sign a message that is not the sign-in text for this account and nonce.
  const lines = message.split("\n");
  if (lines[0] !== "Sign in to Alter" || lines[1] !== `account: ${accountId}` || lines[2] !== `nonce: ${nonce}` || lines.length !== 3) {
    throw new Error("The server asked to sign an unexpected message, so Alter did not send it to your wallet.");
  }
  return { accountId, nonce, message };
}

/** nonce -> wallet signs -> api verifies and sets the session cookie -> /me. */
export async function signInSequence(deps: SignInDeps, accountId: string, prepared?: SignInRequest): Promise<Me> {
  const req = prepared && prepared.accountId === accountId ? prepared : await requestSignIn(deps.post, accountId);
  const signatureMap = await deps.signMessage(accountId, req.message);
  await deps.post("/auth/verify", { accountId, nonce: req.nonce, signatureMap });
  return deps.get<Me>("/me");
}
