import { z } from "zod";

export const AccountIdSchema = z.string().regex(/^0\.0\.(0|[1-9]\d*)$/, "expected a Hedera account ID like 0.0.1234");
export const EvmAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((v) => v.toLowerCase() as `0x${string}`);

export const VaultSchema = z.object({
  contractId: z.string(),
  address: EvmAddressSchema,
  ownerAccountId: AccountIdSchema,
  ownerEvm: EvmAddressSchema,
  deployTx: z.string(),
  url: z.string(),
});
export type Vault = z.infer<typeof VaultSchema>;

export const CallFnSchema = z.enum(["setLimits", "setTokenAllowed", "setPaused", "deposit", "withdraw", "setAgent"]);
export type CallFn = z.infer<typeof CallFnSchema>;

/**
 * Highest gas limit the owner signs for each call. Hedera bills at least 80% of the limit, so a
 * padded limit spends the owner's HBAR. From the measured costs in docs/app/contract.md.
 */
export const CALL_GAS_CAPS: Readonly<Record<CallFn, number>> = {
  setTokenAllowed: 1_000_000,
  setLimits: 300_000,
  deposit: 150_000,
  withdraw: 150_000,
  setPaused: 150_000,
  setAgent: 150_000,
};

/** Highest gas limit of an agent swap the owner co-signs through a scheduled transaction. */
export const OWNER_SWAP_MAX_GAS = 500_000;

/** One owner-signed contract call the api asks the browser wallet to sign. */
export const CallSchema = z
  .object({
    contractId: z.string(),
    fn: CallFnSchema,
    args: z.array(z.union([z.string(), z.boolean()])),
    gas: z.number().int().positive(),
    /** HBAR sent with a payable call, as a decimal string. */
    payableHbar: z.string().optional(),
    /** Plain words shown in the review tray before signing. */
    label: z.string(),
  })
  .refine((c) => c.gas <= CALL_GAS_CAPS[c.fn], {
    path: ["gas"],
    message: "The gas limit is higher than this call ever needs.",
  });
export type Call = z.infer<typeof CallSchema>;

export const AuthNonceInputSchema = z.object({ accountId: AccountIdSchema });
export const AuthNonceResponseSchema = z.object({ nonce: z.string(), message: z.string() });

export const AuthVerifyInputSchema = z.object({
  accountId: AccountIdSchema,
  nonce: z.string().min(16),
  /** base64 signature map returned by hedera_signMessage. */
  signatureMap: z.string().min(1),
});

export const MeSchema = z.object({
  accountId: AccountIdSchema,
  evmAddress: EvmAddressSchema,
  vault: VaultSchema.nullable(),
});
export type Me = z.infer<typeof MeSchema>;

export const VaultInputSchema = z.object({
  perTradeLimit: z.number().positive().max(100_000),
  dailyCap: z.number().positive().max(1_000_000),
}).refine((v) => v.dailyCap >= v.perTradeLimit, { message: "daily cap must be at least the per-trade limit", path: ["dailyCap"] });

export const VaultResponseSchema = z.object({ vault: VaultSchema, deployTx: z.string(), calls: z.array(CallSchema) });

export const ConfirmInputSchema = z.object({ txIds: z.array(z.string().min(1)).max(20) });

/** Where and when a sign-in message is valid. `origin` is the dashboard's origin, e.g. https://alter.example. */
export interface SignInContext {
  origin: string;
  issuedAt: Date;
  expiresAt: Date;
}

const SIGN_IN_HEAD = (accountId: string, nonce: string) => ["Sign in to Alter", `account: ${accountId}`, `nonce: ${nonce}`];
const SIGN_IN_FIELDS = ["domain", "uri", "chain", "issued-at", "expiration-time"];

/** The exact text the wallet signs. With a context it also names the site, the chain and its validity window (CAIP-122 style). */
export function signInMessage(accountId: string, nonce: string, ctx?: SignInContext): string {
  const head = SIGN_IN_HEAD(accountId, nonce);
  if (!ctx) return head.join("\n");
  const m = /^(https?:\/\/([^/?#]+))/i.exec(ctx.origin);
  if (!m) throw new Error(`"${ctx.origin}" is not an http(s) origin`);
  return [
    ...head,
    `domain: ${m[2]!.toLowerCase()}`,
    `uri: ${m[1]!.toLowerCase()}`,
    "chain: hedera:testnet",
    `issued-at: ${ctx.issuedAt.toISOString()}`,
    `expiration-time: ${ctx.expiresAt.toISOString()}`,
  ].join("\n");
}

/** Whether `message` is a sign-in message for this account and nonce, and nothing else. For the browser to check before signing. */
export function isSignInMessageFor(message: string, accountId: string, nonce: string): boolean {
  const lines = message.split("\n");
  const head = SIGN_IN_HEAD(accountId, nonce);
  if (head.some((line, i) => lines[i] !== line)) return false;
  const rest = lines.slice(head.length);
  return rest.length === 0 || (rest.length === SIGN_IN_FIELDS.length && rest.every((l, i) => l.startsWith(`${SIGN_IN_FIELDS[i]}: `)));
}
