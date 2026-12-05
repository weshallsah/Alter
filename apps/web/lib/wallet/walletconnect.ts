import {
  DAppConnector,
  extensionQuery,
  HederaChainId,
  HederaJsonRpcMethod,
  HederaSessionEvent,
} from "@hashgraph/hedera-wallet-connect";
import { AccountId, LedgerId, type Transaction } from "@hiero-ledger/sdk";
import type { Preferred, WalletBackend } from "./backend";
import { signerAccountId } from "./config";
import { failedTx, fetchRevertData, isRevert } from "./revert";
import { freezeForPayer } from "./transactions";

export async function createWalletConnectBackend(projectId: string): Promise<WalletBackend> {
  const connector = new DAppConnector(
    {
      name: "Alter",
      description: "Alter learns how you trade, then trades like you, inside rules you sign.",
      url: window.location.origin,
      icons: [new URL("/icon.svg", window.location.origin).href],
    },
    LedgerId.TESTNET,
    projectId,
    [HederaJsonRpcMethod.SignMessage, HederaJsonRpcMethod.SignAndExecuteTransaction],
    [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
    [HederaChainId.Testnet],
  );
  await connector.init();
  // init() logs and swallows its own failures, so check it actually reached the relay.
  if (!connector.walletConnectClient) throw new Error("Could not reach WalletConnect. Check your connection and try again.");
  // Our dialogs step aside while WalletConnect's QR picker is open (see components/ui/dialog.tsx)
  connector.walletConnectModal?.subscribeModal((state: { open: boolean }) =>
    window.dispatchEvent(new CustomEvent("alter:wallet-modal", { detail: state.open })),
  );

  const current = () => {
    // Drop signers whose session the wallet ended.
    const live = new Set(connector.walletConnectClient?.session.getAll().map((s) => s.topic));
    connector.signers = connector.signers.filter((s) => live.has(s.topic));
    const signer = connector.signers.at(-1);
    return signer ? signer.getAccountId().toString() : null;
  };

  return {
    async restore() {
      return current();
    },

    async connect(preferred: Preferred) {
      const existing = current();
      if (existing) return existing;
      const find = () => connector.extensions.find((e) => e.available && /hashpack/i.test(e.name ?? ""));
      let hashpack = find();
      // The library asks extensions once, 200 ms after load; HashPack may not have been listening yet, so ask again
      for (let i = 0; preferred === "hashpack" && !hashpack && i < 8; i++) {
        extensionQuery();
        await new Promise((r) => setTimeout(r, 200));
        hashpack = find();
      }
      if (preferred === "hashpack" && hashpack) await connector.connectExtension(hashpack.id);
      else await connector.openModal(undefined, true);
      const account = current();
      if (!account) throw new Error("The wallet connected without sharing an account.");
      return account;
    },

    async disconnect() {
      const topics = connector.signers.map((s) => s.topic);
      await Promise.all([...new Set(topics)].map((t) => connector.disconnect(t)));
      connector.signers = [];
    },

    async signMessage(accountId: string, message: string) {
      const res = (await connector.signMessage({ signerAccountId: signerAccountId(accountId), message })) as unknown as {
        signatureMap?: string;
        result?: { signatureMap?: string };
      };
      // The typings wrap the result; the wallet's reply is the bare object.
      const signatureMap = res.signatureMap ?? res.result?.signatureMap;
      if (!signatureMap) throw new Error("The wallet did not return a signature.");
      return signatureMap;
    },

    async execute(accountId: string, tx: Transaction) {
      const signer = connector.getSigner(AccountId.fromString(accountId));
      freezeForPayer(tx, accountId);
      const response = await tx.executeWithSigner(signer);
      const txId = response.transactionId.toString();
      try {
        await response.getReceiptWithSigner(signer);
      } catch (err) {
        throw failedTx(err, txId, isRevert(err) ? await fetchRevertData(txId) : null);
      }
      return txId;
    },
  };
}
