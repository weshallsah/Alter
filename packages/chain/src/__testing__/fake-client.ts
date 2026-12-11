import type { ChainClient } from "../env.js";

export const ROUTER = "0x1689e7b1f10000ae47ebfe339a4f69decd19f602";
export const WETH = "0x4200000000000000000000000000000000000006";
export const FACTORY = "0x7ae58f10f7849ca6f5fb71b7f45cb416c9204b1e";
export const PAIR = "0x00000000000000000000000000000000000000a1";
export const TOKEN = "0x1234567890abcdef1234567890abcdef12345678";
export const VAULT = "0x00000000000000000000000000000000000000b0";
export const OWNER = "0x00000000000000000000000000000000000000c0";
export const AGENT = "0x00000000000000000000000000000000000000d0";

/** Block `n` is mined at GENESIS + 2n seconds, like Base. */
export const GENESIS = 1_800_000_000;
export const blockTime = (n: bigint | number) => GENESIS + 2 * Number(n);

export const setEnv = () => {
  process.env.V2_ROUTER = ROUTER;
  process.env.WETH = WETH;
};

export interface FakeLog {
  address: string;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  eventName?: string;
  args: Record<string, unknown>;
}

export interface FakeOptions {
  latest?: bigint;
  /** Contract code starts at this block (for findDeployBlock). */
  deployBlock?: bigint;
  tokenDecimals?: number;
  tokenSymbol?: string;
  hasPair?: boolean;
  /** Pair reserves as [reserve0, reserve1]; WETH is token0 when ethIsToken0. */
  reserves?: [bigint, bigint];
  ethIsToken0?: boolean;
  logs?: FakeLog[];
  /** Widest getLogs range the "provider" accepts. */
  maxLogRange?: bigint;
  balances?: Record<string, bigint>;
  tokenBalances?: Record<string, bigint>;
  vaultState?: Record<string, unknown>;
}

/** A stand-in for the viem public client: just the calls Alter makes, answered from plain data. No network. */
export function fakeClient(o: FakeOptions = {}) {
  const latest = o.latest ?? 1000n;
  const calls: { method: string; args: unknown[] }[] = [];
  const note = (method: string, ...args: unknown[]) => calls.push({ method, args });
  const client = {
    calls,
    async getBlockNumber() {
      return latest;
    },
    async getBlock({ blockNumber }: { blockNumber: bigint }) {
      note("getBlock", blockNumber);
      if (blockNumber > latest) throw new Error("block not found");
      return { timestamp: BigInt(blockTime(blockNumber)) };
    },
    async getCode({ blockNumber }: { address: string; blockNumber?: bigint }) {
      note("getCode", blockNumber);
      return o.deployBlock !== undefined && (blockNumber ?? latest) >= o.deployBlock ? "0x6080" : undefined;
    },
    async getBalance({ address }: { address: string }) {
      return o.balances?.[address.toLowerCase()] ?? 0n;
    },
    async getLogs({ address, fromBlock, toBlock, event, events }: { address: string; fromBlock: bigint; toBlock: bigint; event?: { name: string }; events?: { name: string }[] }) {
      note("getLogs", fromBlock, toBlock);
      if (o.maxLogRange !== undefined && toBlock - fromBlock + 1n > o.maxLogRange) {
        throw new Error(`eth_getLogs is limited to a ${o.maxLogRange} range`);
      }
      const names = new Set((events ?? [event!]).map((e) => e.name));
      return (o.logs ?? []).filter(
        (l) => l.address.toLowerCase() === address.toLowerCase() && l.blockNumber >= fromBlock && l.blockNumber <= toBlock && names.has(l.eventName!),
      );
    },
    async readContract({ address, functionName, args }: { address: string; functionName: string; args?: unknown[] }) {
      note("readContract", address, functionName, args);
      const a = address.toLowerCase();
      switch (functionName) {
        case "decimals":
          return o.tokenDecimals ?? 18;
        case "symbol":
          if (o.tokenSymbol === undefined) throw new Error("no symbol");
          return o.tokenSymbol;
        case "factory":
          return FACTORY;
        case "getPair":
          return o.hasPair === false ? "0x0000000000000000000000000000000000000000" : PAIR;
        case "token0":
          return o.ethIsToken0 === false ? TOKEN : WETH;
        case "getReserves": {
          const [r0, r1] = o.reserves ?? [10n ** 16n, 1_000n * 10n ** 18n];
          return [r0, r1, 0];
        }
        case "balanceOf":
          return o.tokenBalances?.[`${a}:${String(args?.[0]).toLowerCase()}`] ?? 0n;
        default:
          if (o.vaultState && functionName in o.vaultState) return o.vaultState[functionName];
          throw new Error(`fake client: unexpected ${functionName}`);
      }
    },
  };
  return client as unknown as ChainClient & { calls: typeof calls };
}
