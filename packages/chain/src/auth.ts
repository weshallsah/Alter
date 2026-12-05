import { PrivateKey, PublicKey } from "@hashgraph/sdk";
import { getAccount, type Address } from "./mirror.js";

/** The prefix @hashgraph/hedera-wallet-connect adds before a wallet signs a hedera_signMessage body. */
export const prefixMessageToSign = (message: string) => `\x19Hedera Signed Message:\n${message.length}${message}`;

export interface SignaturePair {
  pubKeyPrefix: Uint8Array;
  ed25519?: Uint8Array;
  ecdsaSecp256k1?: Uint8Array;
}

// proto.SignaturePair field numbers (services/basic_types.proto).
const F_PREFIX = 1;
const F_ED25519 = 3;
const F_ECDSA_SECP256K1 = 6;

function readVarint(buf: Uint8Array, pos: { i: number }): number {
  let result = 0;
  for (let shift = 0; shift < 35; shift += 7) {
    if (pos.i >= buf.length) throw new Error("truncated varint");
    const b = buf[pos.i++]!;
    result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return result;
  }
  throw new Error("varint too long");
}

/** Walk one protobuf message, calling `onBytes` for each length-delimited field and skipping the rest. */
function readFields(buf: Uint8Array, onBytes: (field: number, value: Uint8Array) => void): void {
  const pos = { i: 0 };
  while (pos.i < buf.length) {
    const tag = readVarint(buf, pos);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) readVarint(buf, pos);
    else if (wire === 1) pos.i += 8;
    else if (wire === 5) pos.i += 4;
    else if (wire === 2) {
      const len = readVarint(buf, pos);
      if (pos.i + len > buf.length) throw new Error("truncated field");
      onBytes(field, buf.subarray(pos.i, pos.i + len));
      pos.i += len;
    } else throw new Error(`unsupported wire type ${wire}`);
  }
  if (pos.i !== buf.length) throw new Error("truncated message");
}

/** Decode a protobuf proto.SignatureMap (the bytes behind hedera_signMessage's base64 `signatureMap`). */
export function decodeSignatureMap(bytes: Uint8Array): SignaturePair[] {
  const pairs: SignaturePair[] = [];
  readFields(bytes, (field, value) => {
    if (field !== 1) return;
    const pair: SignaturePair = { pubKeyPrefix: new Uint8Array() };
    readFields(value, (f, v) => {
      if (f === F_PREFIX) pair.pubKeyPrefix = v;
      else if (f === F_ED25519) pair.ed25519 = v;
      else if (f === F_ECDSA_SECP256K1) pair.ecdsaSecp256k1 = v;
    });
    pairs.push(pair);
  });
  return pairs;
}

function varint(n: number): number[] {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}

const field = (num: number, value: Uint8Array) => [...varint(num * 8 + 2), ...varint(value.length), ...value];

export function encodeSignatureMap(pairs: SignaturePair[]): Uint8Array {
  const out: number[] = [];
  for (const p of pairs) {
    const inner = [
      ...field(F_PREFIX, p.pubKeyPrefix),
      ...(p.ed25519 ? field(F_ED25519, p.ed25519) : []),
      ...(p.ecdsaSecp256k1 ? field(F_ECDSA_SECP256K1, p.ecdsaSecp256k1) : []),
    ];
    out.push(...field(1, Uint8Array.from(inner)));
  }
  return Uint8Array.from(out);
}

/** The `key` object of a mirror node account. */
export type MirrorKey = { _type: string; key: string } | null | undefined;

export class UnsupportedKeyError extends Error {}

/** Only single ED25519 and ECDSA(secp256k1) keys can sign in; key lists and threshold keys cannot. */
export function publicKeyFromMirror(key: MirrorKey): PublicKey {
  if (key?._type === "ED25519") return PublicKey.fromStringED25519(key.key);
  if (key?._type === "ECDSA_SECP256K1") return PublicKey.fromStringECDSA(key.key);
  throw new UnsupportedKeyError(`accounts with a ${key?._type ?? "missing"} key cannot sign in`);
}

const startsWith = (whole: Uint8Array, prefix: Uint8Array) =>
  prefix.length <= whole.length && prefix.every((b, i) => whole[i] === b);

/** True when any signature in the map is `publicKey`'s signature over the prefixed message. */
export function verifyMessageSignature(message: string, base64SignatureMap: string, publicKey: PublicKey): boolean {
  let pairs: SignaturePair[];
  try {
    pairs = decodeSignatureMap(Buffer.from(base64SignatureMap, "base64"));
  } catch {
    return false;
  }
  const signed = Buffer.from(prefixMessageToSign(message), "utf8");
  const raw = publicKey.toBytesRaw();
  return pairs.some((p) => {
    const signature = p.ed25519 ?? p.ecdsaSecp256k1;
    if (!signature || (p.pubKeyPrefix.length > 0 && !startsWith(raw, p.pubKeyPrefix))) return false;
    try {
      return publicKey.verify(signed, signature);
    } catch {
      return false;
    }
  });
}

/** What a wallet returns for hedera_signMessage, made with a local key (tests and the dev signer). */
export function signMessageAsWallet(key: PrivateKey, message: string): string {
  const signature = key.sign(Buffer.from(prefixMessageToSign(message), "utf8"));
  const pubKeyPrefix = key.publicKey.toBytesRaw();
  const pair: SignaturePair = key.type === "ED25519" ? { pubKeyPrefix, ed25519: signature } : { pubKeyPrefix, ecdsaSecp256k1: signature };
  return Buffer.from(encodeSignatureMap([pair])).toString("base64");
}

export interface AccountIdentity {
  accountId: string;
  /** Mirror `evm_address`: the ECDSA alias, or the long-zero address for accounts without one (ED25519). */
  evmAddress: Address;
  key: MirrorKey;
}

export function identityFromMirror(info: { account: string; evm_address: string; key?: MirrorKey }): AccountIdentity {
  return { accountId: info.account, evmAddress: info.evm_address.toLowerCase() as Address, key: info.key ?? null };
}

export const getAccountIdentity = async (accountId: string) => identityFromMirror(await getAccount(accountId));
