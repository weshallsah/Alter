// @vitest-environment jsdom
import { signInMessage } from "@alter/core";
import { recoverMessageAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInjectedBackend, findProvider, NO_WALLET, NOT_AUTHORIZED, withReauthorize, switchToBaseSepolia, WRONG_CHAIN, type Eip1193 } from "./injected-backend";
import { requestSignIn, signInSequence } from "./sign-in";

const owner = privateKeyToAccount(generatePrivateKey());
const ACCOUNT = owner.address.toLowerCase();
const VAULT = "0x0000000000000000000000000000000000001b59";
const HASH = `0x${"ab".repeat(32)}`;

interface Fake {
  provider: Eip1193;
  calls: { method: string; params?: unknown }[];
  state: { chainId: string; accounts: string[]; switchError?: unknown; receiptStatus: string; contractAddress: string | null };
}

/** A stand-in for window.ethereum: tracks its chain, signs personal_sign with a real key, never touches a network. */
function fakeWallet(chainId = "0x14a34"): Fake {
  const calls: Fake["calls"] = [];
  const state: Fake["state"] = { chainId, accounts: [ACCOUNT], receiptStatus: "0x1", contractAddress: null };
  const provider = {
    async request({ method, params }: { method: string; params?: unknown }) {
      calls.push({ method, params });
      switch (method) {
        case "eth_chainId":
          return state.chainId;
        case "eth_accounts":
        case "eth_requestAccounts":
          return state.accounts;
        case "wallet_switchEthereumChain":
          if (state.switchError) {
            const err = state.switchError;
            // A wallet that learns the chain after wallet_addEthereumChain lets the next switch pass.
            throw err;
          }
          state.chainId = (params as [{ chainId: string }])[0].chainId;
          return null;
        case "wallet_addEthereumChain":
          state.chainId = (params as [{ chainId: string }])[0].chainId;
          state.switchError = undefined;
          return null;
        case "personal_sign": {
          const [hex] = params as [`0x${string}`, string];
          return owner.signMessage({ message: { raw: hex } });
        }
        case "eth_sendTransaction":
          return HASH;
        case "eth_blockNumber":
          return "0x10";
        case "eth_getTransactionReceipt":
          return {
            status: state.receiptStatus,
            blockNumber: "0x1",
            blockHash: `0x${"1".repeat(64)}`,
            transactionHash: HASH,
            transactionIndex: "0x0",
            from: ACCOUNT,
            to: null,
            cumulativeGasUsed: "0x1",
            gasUsed: "0x1",
            effectiveGasPrice: "0x1",
            logs: [],
            logsBloom: `0x${"0".repeat(512)}`,
            type: "0x2",
            contractAddress: state.contractAddress,
          };
        case "eth_call":
          throw Object.assign(new Error("execution reverted"), { data: "0xa457a502" });
        default:
          throw new Error(`unmocked ${method}`);
      }
    },
  } as unknown as Eip1193;
  return { provider, calls, state };
}

const storage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const sent = (f: Fake) => f.calls.filter((c) => c.method === "eth_sendTransaction" || c.method === "personal_sign");
const tx = { to: VAULT as `0x${string}`, data: "0x1234" as `0x${string}`, value: 0n, gas: 100_000n };

describe("chain switch on connect", () => {
  it("does nothing when already on Base Sepolia", async () => {
    const f = fakeWallet();
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    expect(await b.connect("any")).toBe(ACCOUNT);
    expect(f.calls.map((c) => c.method)).not.toContain("wallet_switchEthereumChain");
  });

  it("asks the wallet to switch to 0x14a34", async () => {
    const f = fakeWallet("0x1");
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    await b.connect("any");
    expect(f.calls.find((c) => c.method === "wallet_switchEthereumChain")?.params).toEqual([{ chainId: "0x14a34" }]);
  });

  it("adds the chain when the wallet answers 4902, then ends up on it", async () => {
    const f = fakeWallet("0x1");
    f.state.switchError = Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
    await switchToBaseSepolia(f.provider);
    const add = f.calls.find((c) => c.method === "wallet_addEthereumChain");
    expect(add?.params).toMatchObject([{ chainId: "0x14a34", chainName: "Base Sepolia", nativeCurrency: { symbol: "ETH", decimals: 18 } }]);
    expect(f.state.chainId).toBe("0x14a34");
  });

  it("also reads 4902 from a nested wallet error (MetaMask wraps it)", async () => {
    const f = fakeWallet("0x1");
    f.state.switchError = Object.assign(new Error("internal"), { code: -32603, data: { originalError: { code: 4902 } } });
    await switchToBaseSepolia(f.provider);
    expect(f.calls.some((c) => c.method === "wallet_addEthereumChain")).toBe(true);
  });

  it("refuses when the wallet will not switch", async () => {
    const f = fakeWallet("0x1");
    f.state.switchError = Object.assign(new Error("nope"), { code: -32000 });
    await expect(switchToBaseSepolia(f.provider)).rejects.toThrow(WRONG_CHAIN);
    expect(f.calls.some((c) => c.method === "wallet_addEthereumChain")).toBe(false);
  });

  it("refuses when the wallet claims success but stays on another chain", async () => {
    const f = fakeWallet("0x1");
    const request = f.provider.request.bind(f.provider) as (a: { method: string; params?: unknown }) => Promise<unknown>;
    const stuck = { request: (a: { method: string; params?: unknown }) => (a.method === "wallet_switchEthereumChain" ? Promise.resolve(null) : request(a)) } as unknown as Eip1193;
    await expect(switchToBaseSepolia(stuck)).rejects.toThrow(WRONG_CHAIN);
  });

  it("lets a user rejection (4001) through unchanged", async () => {
    const f = fakeWallet("0x1");
    f.state.switchError = Object.assign(new Error("User rejected the request."), { code: 4001 });
    await expect(switchToBaseSepolia(f.provider)).rejects.toThrow(/rejected/);
  });

  it("connect refuses on a wallet that cannot reach Base Sepolia", async () => {
    const f = fakeWallet("0x1");
    f.state.switchError = Object.assign(new Error("no"), { code: -1 });
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    await expect(b.connect("any")).rejects.toThrow(/Base Sepolia only/);
  });
});

describe("chain refusal before every signature and send", () => {
  let f: Fake;
  beforeEach(() => {
    f = fakeWallet();
  });

  it("signs a message and sends a transaction on Base Sepolia", async () => {
    const b = await createInjectedBackend({ provider: f.provider, storage: storage(), pollMs: 5 });
    expect(await b.signMessage(ACCOUNT, "hi")).toMatch(/^0x[0-9a-f]+$/);
    expect(await b.execute(ACCOUNT, tx)).toBe(HASH);
  });

  it("refuses personal_sign on another chain and never calls the wallet to sign", async () => {
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    f.state.chainId = "0x1";
    await expect(b.signMessage(ACCOUNT, "hi")).rejects.toThrow(WRONG_CHAIN);
    expect(sent(f)).toEqual([]);
  });

  it("refuses to send on another chain, even right after a good one (the chain is re-checked each time)", async () => {
    const b = await createInjectedBackend({ provider: f.provider, storage: storage(), pollMs: 5 });
    await b.execute(ACCOUNT, tx);
    f.state.chainId = "0x2105";
    await expect(b.execute(ACCOUNT, tx)).rejects.toThrow(WRONG_CHAIN);
    await expect(b.deploy(ACCOUNT, { agent: VAULT as `0x${string}`, router: VAULT as `0x${string}`, weth: VAULT as `0x${string}`, perTradeLimit: 1n, dailyCap: 1n })).rejects.toThrow(WRONG_CHAIN);
    expect(f.calls.filter((c) => c.method === "eth_sendTransaction")).toHaveLength(1);
  });

  it("refuses when the wallet switched to an account the app did not sign in", async () => {
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    f.state.accounts = ["0x00000000000000000000000000000000000000aa"];
    await expect(b.execute(ACCOUNT, tx)).rejects.toThrow(/no longer shares/);
    expect(sent(f)).toEqual([]);
  });
});

describe("sign-in message signing (EIP-191)", () => {
  it("signs the exact sign-in message and the signature recovers to the owner", async () => {
    const f = fakeWallet();
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    const ctx = { origin: "https://app.altrego.org", issuedAt: new Date("2026-12-05T00:00:00Z"), expiresAt: new Date("2026-12-05T00:05:00Z") };
    const nonce = "n".repeat(32);
    const message = signInMessage(ACCOUNT, nonce, ctx);
    const signature = await b.signMessage(ACCOUNT, message);
    expect((await recoverMessageAddress({ message, signature: signature as `0x${string}` })).toLowerCase()).toBe(ACCOUNT);
    expect(f.calls.find((c) => c.method === "personal_sign")?.params).toEqual([expect.stringMatching(/^0x/), ACCOUNT]);
  });

  it("works through signInSequence with the page's own checks", async () => {
    const f = fakeWallet();
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    const site = { host: "app.altrego.org", origin: "https://app.altrego.org" };
    const ctx = { origin: site.origin, issuedAt: new Date("2026-12-05T00:00:00Z"), expiresAt: new Date("2026-12-05T00:05:00Z") };
    const now = () => new Date("2026-12-05T00:01:00Z");
    const posts: { path: string; body: { signature?: string } }[] = [];
    const post = async <T,>(path: string, body: unknown) => {
      posts.push({ path, body: body as { signature?: string } });
      return (path === "/auth/nonce" ? { nonce: "n".repeat(32), message: signInMessage(ACCOUNT, "n".repeat(32), ctx) } : {}) as T;
    };
    const me = { accountId: ACCOUNT, evmAddress: ACCOUNT, vault: null };
    const req = await requestSignIn(post, ACCOUNT, site, now);
    await signInSequence({ post, get: async <T,>() => me as T, signMessage: (a, m) => b.signMessage(a, m), site, now }, ACCOUNT, req);
    const verify = posts.find((p) => p.path === "/auth/verify")!;
    expect((await recoverMessageAddress({ message: req.message, signature: verify.body.signature as `0x${string}` })).toLowerCase()).toBe(ACCOUNT);
  });
});

describe("transactions and reverts", () => {
  it("throws a revert with the hash and the vault's error data", async () => {
    const f = fakeWallet();
    f.state.receiptStatus = "0x0";
    const b = await createInjectedBackend({ provider: f.provider, storage: storage(), pollMs: 5 });
    await expect(b.execute(ACCOUNT, tx)).rejects.toMatchObject({ txId: HASH, revert: "0xa457a502" });
  });

  it("deploys the vault with the connected account as owner_ and reports the address", async () => {
    const f = fakeWallet();
    f.state.contractAddress = VAULT;
    const b = await createInjectedBackend({ provider: f.provider, storage: storage(), pollMs: 5 });
    const agent = "0x00000000000000000000000000000000000000a1" as const;
    const router = "0x00000000000000000000000000000000000000b2" as const;
    const weth = "0x4200000000000000000000000000000000000006" as const;
    const out = await b.deploy(ACCOUNT, { agent, router, weth, perTradeLimit: 200_000_000_000_000n, dailyCap: 2_000_000_000_000_000n });
    expect(out).toEqual({ address: VAULT, txHash: HASH });
    const send = f.calls.find((c) => c.method === "eth_sendTransaction")!.params as [{ from: string; to?: string; data: string }];
    expect(send[0].from.toLowerCase()).toBe(ACCOUNT);
    expect(send[0].to).toBeUndefined();
    // constructor args are the last 6 words: owner, agent, router, weth, perTrade, daily
    const words = send[0].data.slice(-64 * 6).match(/.{64}/g)!;
    expect(words[0]!.slice(24)).toBe(ACCOUNT.slice(2));
    expect(words[1]!.slice(24)).toBe(agent.slice(2));
    expect(words[2]!.slice(24)).toBe(router.slice(2));
    expect(words[3]!.slice(24)).toBe(weth.slice(2));
    expect(BigInt(`0x${words[4]}`)).toBe(200_000_000_000_000n);
    expect(BigInt(`0x${words[5]}`)).toBe(2_000_000_000_000_000n);
  });
});

describe("Base Builder Code attribution", () => {
  const MARKER = "80218021802180218021802180218021";
  const afterEach_ = () => vi.unstubAllEnvs();
  it("appends the ERC-8021 suffix to execute but not to deploy, and changes nothing without a code", async () => {
    try {
      const run = async () => {
        const f = fakeWallet();
        f.state.contractAddress = VAULT;
        const b = await createInjectedBackend({ provider: f.provider, storage: storage(), pollMs: 5 });
        await b.execute(ACCOUNT, tx);
        const w = "0x4200000000000000000000000000000000000006" as const;
        await b.deploy(ACCOUNT, { agent: w, router: w, weth: w, perTradeLimit: 1n, dailyCap: 2n });
        const sends = f.calls.filter((c) => c.method === "eth_sendTransaction").map((c) => (c.params as [{ data: string }])[0].data);
        return { exec: sends[0]!, deploy: sends[1]! };
      };
      vi.stubEnv("NEXT_PUBLIC_BUILDER_CODE", "");
      const plain = await run();
      expect(plain.exec).toBe(tx.data);
      vi.stubEnv("NEXT_PUBLIC_BUILDER_CODE", "bc_b7k3p9da");
      const coded = await run();
      expect(coded.exec).toBe(`${tx.data}62635f62376b33703964610b0080218021802180218021802180218021`);
      expect(coded.exec.endsWith(MARKER)).toBe(true);
      expect(coded.deploy).toBe(plain.deploy);
      expect(coded.deploy.endsWith(MARKER)).toBe(false);
    } finally {
      afterEach_();
    }
  });
});

describe("provider discovery", () => {
  const announce = (win: EventTarget, rdns: string, provider: Eip1193) =>
    win.addEventListener("eip6963:requestProvider", () => win.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { rdns, name: rdns }, provider } })));

  it("prefers MetaMask, then Coinbase Wallet, among EIP-6963 announcements", async () => {
    const win = new EventTarget() as unknown as Window;
    const other = { request: vi.fn() } as unknown as Eip1193;
    const cb = { request: vi.fn() } as unknown as Eip1193;
    const mm = { request: vi.fn() } as unknown as Eip1193;
    announce(win, "app.other", other);
    announce(win, "com.coinbase.wallet", cb);
    expect(await findProvider(win, 0)).toBe(cb);
    announce(win, "io.metamask", mm);
    expect(await findProvider(win, 0)).toBe(mm);
  });

  it("falls back to window.ethereum, and says so when there is no wallet", async () => {
    const eth = { request: vi.fn() } as unknown as Eip1193;
    const win = Object.assign(new EventTarget(), { ethereum: eth }) as unknown as Window;
    expect(await findProvider(win, 0)).toBe(eth);
    await expect(findProvider(new EventTarget() as unknown as Window, 0)).rejects.toThrow(NO_WALLET);
  });
});

describe("restore", () => {
  it("returns null until the owner has connected, then the shared account without prompting", async () => {
    const f = fakeWallet();
    const b = await createInjectedBackend({ provider: f.provider, storage: storage() });
    expect(await b.restore()).toBeNull();
    await b.connect("any");
    f.calls.length = 0;
    expect(await b.restore()).toBe(ACCOUNT);
    expect(f.calls.map((c) => c.method)).toEqual(["eth_accounts"]);
  });
});

describe("error 4100 (wallet has not authorized this site/account)", () => {
  const err4100 = () => Object.assign(new Error("The requested method and/or account has not been authorized by the user."), { code: 4100 });

  it("asks to connect again once, then retries the request", async () => {
    const calls: string[] = [];
    let failed = false;
    const provider = {
      request: async ({ method }: { method: string }) => {
        calls.push(method);
        if (method === "personal_sign" && !failed) {
          failed = true;
          throw err4100();
        }
        return method === "eth_requestAccounts" ? ["0xabc"] : "0xsig";
      },
    } as unknown as Eip1193;
    expect(await withReauthorize(provider).request({ method: "personal_sign" } as never)).toBe("0xsig");
    expect(calls).toEqual(["personal_sign", "eth_requestAccounts", "personal_sign"]);
  });

  it("says what to do when it is still refused", async () => {
    const provider = { request: async () => Promise.reject(err4100()) } as unknown as Eip1193;
    await expect(withReauthorize(provider).request({ method: "eth_sendTransaction" } as never)).rejects.toThrow(NOT_AUTHORIZED);
  });

  it("passes a user rejection (4001) through", async () => {
    const calls: string[] = [];
    const provider = {
      request: async ({ method }: { method: string }) => {
        calls.push(method);
        if (method === "eth_requestAccounts") throw Object.assign(new Error("rejected"), { code: 4001 });
        throw err4100();
      },
    } as unknown as Eip1193;
    await expect(withReauthorize(provider).request({ method: "personal_sign" } as never)).rejects.toMatchObject({ code: 4001 });
  });
});
