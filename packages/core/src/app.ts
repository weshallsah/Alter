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
  /** False for a vault made before selling existed (it can only buy); left out when it could not be read. */
  canSell: z.boolean().optional(),
  /**
   * Set while the owner moves from an old vault (one that can only buy) to this one: the old vault, which the
   * owner may still sign calls on until the move is done.
   */
  movingFrom: z.object({ contractId: z.string(), address: EvmAddressSchema }).optional(),
});
export type Vault = z.infer<typeof VaultSchema>;

/**
 * What the owner may sign. Every call targets one of the owner's own vaults. `depositToken` is no contract call:
 * it is a plain token transfer from the owner's account into the vault named by `contractId`.
 */
export const CallFnSchema = z.enum(["setLimits", "setTokenAllowed", "setPaused", "deposit", "withdraw", "setAgent", "withdrawToken", "depositToken", "ownerSwap", "ownerSell"]);
export type CallFn = z.infer<typeof CallFnSchema>;

/** Highest gas limit of an agent swap the owner co-signs through a scheduled transaction. */
export const OWNER_SWAP_MAX_GAS = 500_000;
/**
 * Gas for any sell (the agent's sell(), a scheduled or chat ownerSell): the vault reads its token balance,
 * approves the router and the router pulls the token and unwraps WHBAR, all through HTS. Measured 1,684,568
 * gas on testnet for SAUCE (2026-12-06); 400k and 500k limits ran out of gas. About 20% headroom.
 */
export const OWNER_SELL_MAX_GAS = 2_000_000;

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
  // An HTS transfer out of the vault through the token's ERC-20 facade.
  withdrawToken: 300_000,
  // Not a contract call: a token transfer has no gas. The schema needs a positive number, so it is always 1.
  depositToken: 1,
  // A trade the owner asks for in the chat and signs themselves: the same caps as a scheduled owner trade.
  ownerSwap: OWNER_SWAP_MAX_GAS,
  ownerSell: OWNER_SELL_MAX_GAS,
};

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

const SIGN_IN_TITLE = "Sign in to Alter";
/** The wallet shows the first line most prominently, so it names the site. */
const SIGN_IN_HEAD = (accountId: string, nonce: string, domain?: string) => [
  domain ? `${SIGN_IN_TITLE} at ${domain}` : SIGN_IN_TITLE,
  `account: ${accountId}`,
  `nonce: ${nonce}`,
];
const SIGN_IN_FIELDS = ["domain", "uri", "chain", "issued-at", "expiration-time"] as const;
export const SIGN_IN_CHAIN = "hedera:testnet";
/** How far a message's issued-at may be from the browser's clock. */
export const SIGN_IN_CLOCK_SKEW_MS = 5 * 60_000;

/** The page asking for the signature, as the browser sees it: `location.host` and `location.origin`. */
export interface SignInSite {
  host: string;
  origin: string;
}

/** The exact text the wallet signs. With a context it also names the site, the chain and its validity window (CAIP-122 style). */
export function signInMessage(accountId: string, nonce: string, ctx?: SignInContext): string {
  if (!ctx) return SIGN_IN_HEAD(accountId, nonce).join("\n");
  const m = /^(https?:\/\/([^/?#]+))/i.exec(ctx.origin);
  if (!m) throw new Error(`"${ctx.origin}" is not an http(s) origin`);
  const domain = m[2]!.toLowerCase();
  return [
    ...SIGN_IN_HEAD(accountId, nonce, domain),
    `domain: ${domain}`,
    `uri: ${m[1]!.toLowerCase()}`,
    `chain: ${SIGN_IN_CHAIN}`,
    `issued-at: ${ctx.issuedAt.toISOString()}`,
    `expiration-time: ${ctx.expiresAt.toISOString()}`,
  ].join("\n");
}

const isoTime = (text: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(text) ? Date.parse(text) : NaN);

/**
 * Whether `message` is a sign-in message for this account and nonce, and nothing else. For the browser to check
 * before signing. With `site`, the message must also name this page: domain is `site.host`, uri is `site.origin`,
 * it has not expired at `now`, and its issued-at is within SIGN_IN_CLOCK_SKEW_MS of `now`.
 */
export function isSignInMessageFor(message: string, accountId: string, nonce: string, site?: SignInSite, now: Date = new Date()): boolean {
  const lines = message.split("\n");
  if (lines.length === 3) return !site && lines.every((l, i) => l === SIGN_IN_HEAD(accountId, nonce)[i]);
  if (lines.length !== 3 + SIGN_IN_FIELDS.length) return false;
  const values: Record<string, string> = {};
  for (const [i, name] of SIGN_IN_FIELDS.entries()) {
    const line = lines[3 + i]!;
    if (!line.startsWith(`${name}: `)) return false;
    values[name] = line.slice(name.length + 2);
  }
  const domain = values.domain!;
  if (SIGN_IN_HEAD(accountId, nonce, domain).some((l, i) => lines[i] !== l)) return false;
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(domain) || !["http://", "https://"].some((p) => values.uri === `${p}${domain}`)) return false;
  if (values.chain !== SIGN_IN_CHAIN) return false;
  const issuedAt = isoTime(values["issued-at"]!);
  const expiresAt = isoTime(values["expiration-time"]!);
  if (Number.isNaN(issuedAt) || Number.isNaN(expiresAt) || expiresAt <= issuedAt) return false;
  if (!site) return true;
  return (
    domain === site.host.toLowerCase() &&
    values.uri === site.origin.toLowerCase() &&
    expiresAt > now.getTime() &&
    Math.abs(issuedAt - now.getTime()) <= SIGN_IN_CLOCK_SKEW_MS
  );
}
