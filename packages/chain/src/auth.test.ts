import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PrivateKey } from "@hashgraph/sdk";
import { describe, expect, it } from "vitest";
import {
  decodeSignatureMap,
  identityFromMirror,
  prefixMessageToSign,
  publicKeyFromMirror,
  signMessageAsWallet,
  UnsupportedKeyError,
  verifyMessageSignature,
} from "./auth.js";
import { VAULT_BYTECODE } from "./vault-bytecode.js";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"));
const message = "Sign in to Alter\naccount: 0.0.1234\nnonce: 0123456789abcdef0123456789abcdef";

// The wallet encodes with @hiero-ledger/proto; it is reachable through the SDK's own dependency.
const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@hashgraph/sdk"));
const { proto } = sdkRequire("@hiero-ledger/proto") as {
  proto: {
    SignatureMap: {
      create(v: unknown): unknown;
      encode(v: unknown): { finish(): Uint8Array };
      decode(b: Uint8Array): { sigPair: { pubKeyPrefix: Uint8Array; ed25519?: Uint8Array; ECDSASecp256k1?: Uint8Array }[] };
    };
  };
};

/** Exactly what hedera-wallet-connect's wallet does for hedera_signMessage (lib/wallet/index.js + shared/utils.js). */
function walletConnectSign(key: PrivateKey, body: string): string {
  const signature = key.sign(Buffer.from(prefixMessageToSign(body)));
  const pair = key.type === "ED25519" ? { pubKeyPrefix: key.publicKey.toBytesRaw(), ed25519: signature } : { pubKeyPrefix: key.publicKey.toBytesRaw(), ECDSASecp256k1: signature };
  return Buffer.from(proto.SignatureMap.encode(proto.SignatureMap.create({ sigPair: [pair] })).finish()).toString("base64");
}

const keys = { ED25519: PrivateKey.generateED25519(), ECDSA: PrivateKey.generateECDSA() };
const mirrorKey = (k: PrivateKey) =>
  k.type === "ED25519" ? { _type: "ED25519", key: k.publicKey.toStringRaw() } : { _type: "ECDSA_SECP256K1", key: k.publicKey.toStringRaw() };

describe("prefixMessageToSign", () => {
  it("matches hedera-wallet-connect: \\x19, the label, the UTF-16 length, then the message", () => {
    expect(prefixMessageToSign("hello")).toBe("\x19Hedera Signed Message:\n5hello");
  });
});

describe.each(Object.entries(keys))("%s sign-in signature", (_name, key) => {
  it("verifies a signature map made the way the wallet makes it", () => {
    const sigMap = walletConnectSign(key, message);
    expect(verifyMessageSignature(message, sigMap, publicKeyFromMirror(mirrorKey(key)))).toBe(true);
  });

  it("signMessageAsWallet produces the same protobuf the wallet produces", () => {
    const ours = proto.SignatureMap.decode(Buffer.from(signMessageAsWallet(key, message), "base64"));
    expect(ours.sigPair).toHaveLength(1);
    expect(Buffer.from(ours.sigPair[0]!.pubKeyPrefix)).toEqual(Buffer.from(key.publicKey.toBytesRaw()));
    expect(key.type === "ED25519" ? ours.sigPair[0]!.ed25519 : ours.sigPair[0]!.ECDSASecp256k1).toHaveLength(64);
    const theirs = decodeSignatureMap(Buffer.from(walletConnectSign(key, message), "base64"));
    expect(Buffer.from(theirs[0]!.pubKeyPrefix)).toEqual(Buffer.from(key.publicKey.toBytesRaw()));
  });

  it("fails for another account's key", () => {
    const other = key.type === "ED25519" ? PrivateKey.generateED25519() : PrivateKey.generateECDSA();
    expect(verifyMessageSignature(message, signMessageAsWallet(key, message), publicKeyFromMirror(mirrorKey(other)))).toBe(false);
  });

  it("fails for a different message or nonce", () => {
    const sigMap = signMessageAsWallet(key, message);
    expect(verifyMessageSignature(message.replace("0123", "9999"), sigMap, publicKeyFromMirror(mirrorKey(key)))).toBe(false);
  });

  it("fails when the message was signed without the prefix", () => {
    const raw = key.sign(Buffer.from(message));
    const pair = key.type === "ED25519" ? { pubKeyPrefix: key.publicKey.toBytesRaw(), ed25519: raw } : { pubKeyPrefix: key.publicKey.toBytesRaw(), ECDSASecp256k1: raw };
    const sigMap = Buffer.from(proto.SignatureMap.encode(proto.SignatureMap.create({ sigPair: [pair] })).finish()).toString("base64");
    expect(verifyMessageSignature(message, sigMap, publicKeyFromMirror(mirrorKey(key)))).toBe(false);
  });
});

describe("verifyMessageSignature on bad input", () => {
  it("is false for garbage, an empty map and a map without signatures", () => {
    const pk = keys.ED25519.publicKey;
    expect(verifyMessageSignature(message, "not base64 at all!!", pk)).toBe(false);
    expect(verifyMessageSignature(message, "", pk)).toBe(false);
    const empty = Buffer.from(proto.SignatureMap.encode(proto.SignatureMap.create({ sigPair: [{ pubKeyPrefix: pk.toBytesRaw() }] })).finish());
    expect(verifyMessageSignature(message, empty.toString("base64"), pk)).toBe(false);
  });
});

describe("mirror account keys (recorded testnet responses)", () => {
  it("reads an ED25519 account: raw key, long-zero EVM address", () => {
    const info = fixture("account.ed25519.testnet.json");
    const id = identityFromMirror(info);
    expect(id.evmAddress).toBe("0x0000000000000000000000000000000000000002");
    expect(publicKeyFromMirror(id.key).toStringRaw()).toBe(info.key.key);
  });

  it("reads an ECDSA account: compressed key, alias EVM address", () => {
    const info = fixture("account.ecdsa.testnet.json");
    const id = identityFromMirror(info);
    expect(id.evmAddress).toBe("0xe7c2ba03432c3a472a6cea669cf8edc2505c468d");
    expect(publicKeyFromMirror(id.key).toStringRaw()).toBe(info.key.key);
  });

  it("refuses key lists and missing keys", () => {
    expect(() => publicKeyFromMirror({ _type: "ProtobufEncoded", key: "0a05" })).toThrow(UnsupportedKeyError);
    expect(() => publicKeyFromMirror(null)).toThrow(UnsupportedKeyError);
  });
});

describe("VAULT_BYTECODE", () => {
  const artifact = new URL("../../../contracts/artifacts/contracts/AlterVault.sol/AlterVault.json", import.meta.url);
  it.skipIf(!existsSync(artifact))("matches the compiled AlterVault artifact (run pnpm --filter @alter/chain gen:vault if not)", () => {
    expect(VAULT_BYTECODE).toBe(JSON.parse(readFileSync(artifact, "utf8")).bytecode);
  });
});
