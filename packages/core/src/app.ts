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

/** One owner-signed contract call the api asks the browser wallet to sign. */
export const CallSchema = z.object({
  contractId: z.string(),
  fn: CallFnSchema,
  args: z.array(z.union([z.string(), z.boolean()])),
  gas: z.number().int().positive(),
  /** HBAR sent with a payable call, as a decimal string. */
  payableHbar: z.string().optional(),
  /** Plain words shown in the review tray before signing. */
  label: z.string(),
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

export const signInMessage = (accountId: string, nonce: string) => `Sign in to Alter\naccount: ${accountId}\nnonce: ${nonce}`;
