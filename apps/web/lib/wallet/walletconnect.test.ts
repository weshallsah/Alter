import { describe, expect, it, vi } from "vitest";

const signer = {};
const connector = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@hashgraph/hedera-wallet-connect", () => ({
  DAppConnector: vi.fn(function () {
    return connector.current;
  }),
  HederaChainId: { Testnet: "hedera:testnet" },
  HederaJsonRpcMethod: {},
  HederaSessionEvent: {},
}));
vi.mock("./transactions", () => ({ freezeForPayer: (tx: unknown) => tx }));

import { createWalletConnectBackend } from "./walletconnect";

describe("WalletConnect execute", () => {
  it("keeps the transaction ID and the revert reason when the receipt fails", async () => {
    vi.stubGlobal("window", { location: { origin: "http://x" } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error_message: "0x30cd7471" }))));
    connector.current = { init: async () => {}, walletConnectClient: {}, getSigner: () => signer, signers: [], extensions: [] };
    const status = { toString: () => "CONTRACT_REVERT_EXECUTED" };
    const tx = {
      executeWithSigner: async () => ({
        transactionId: { toString: () => "0.0.42@1700000000.000000001" },
        getReceiptWithSigner: async () => {
          throw Object.assign(new Error("receipt contained error status CONTRACT_REVERT_EXECUTED"), { status });
        },
      }),
    };
    const b = await createWalletConnectBackend("p");
    const err = await b.execute("0.0.42", tx as never).catch((e: unknown) => e);
    expect(err).toMatchObject({ txId: "0.0.42@1700000000.000000001", revert: "0x30cd7471" });
    const { plainWalletError } = await import("./errors");
    expect(plainWalletError(err)).toBe("The vault refused the call. Only the vault's owner can do this.");
    vi.unstubAllGlobals();
  });
});
