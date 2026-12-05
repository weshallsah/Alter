// Moving an owner from a vault made before selling existed to a new one that can sell. The old contract cannot be
// upgraded, so the api deploys a new vault and the owner signs, in order, the calls that empty the old one into it.

import { idToAddress, type TokenInfo } from "@alter/chain";
import { CALL_GAS_CAPS, sameTokenId, type Call } from "@alter/core";

const TINYBAR = 100_000_000n;
// Measured in docs/app/contract.md: an HTS transfer out of the vault through the ERC-20 facade.
const WITHDRAW_TOKEN_GAS = 200_000;
const WITHDRAW_GAS = 100_000;
const DEPOSIT_GAS = 100_000;
const ALLOW_GAS = 900_000;

/** 150000000n -> "1.5". */
export function tinybarText(tinybar: bigint): string {
  const whole = tinybar / TINYBAR;
  const frac = (tinybar % TINYBAR).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** 1234500n with 6 decimals -> "1.2345". */
export function unitsText(units: bigint, decimals: number): string {
  if (decimals === 0) return units.toString();
  const s = units.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

export interface MoveInput {
  from: { contractId: string };
  to: { contractId: string };
  /** HBAR in the old vault, in tinybar. */
  hbar: bigint;
  /** Tokens the new vault must allow: the old vault's allowlist, the tokens it holds, and those of the owner's cards. */
  allow: TokenInfo[];
  /** Tokens the old vault holds, in their smallest unit. */
  held: { token: TokenInfo; units: bigint }[];
  /** Whether the owner's account can take each held token (associated, or associates on its own). */
  canReceive: (tokenId: string) => boolean;
}

export interface MovePlan {
  calls: Call[];
  /** Held tokens the owner's account cannot receive, so they stay in the old vault. */
  left: { tokenId: string; symbol: string; amount: string }[];
}

/**
 * The calls, in signing order. Tokens are allowed on the new vault first (which associates it), so every token
 * that leaves the old vault has somewhere to go. Each withdrawal from the old vault is followed by the deposit
 * of the same amount into the new one; anything withdrawn lands in the owner's own account in between.
 */
export function movePlan(m: MoveInput): MovePlan {
  const calls: Call[] = [];
  const left: MovePlan["left"] = [];
  const allowed: TokenInfo[] = [];
  for (const t of m.allow) if (!allowed.some((a) => sameTokenId(a.tokenId, t.tokenId))) allowed.push(t);
  for (const t of allowed) {
    calls.push({
      contractId: m.to.contractId,
      fn: "setTokenAllowed",
      args: [idToAddress(t.tokenId), true],
      gas: ALLOW_GAS,
      label: `Allow ${t.symbol} (${t.tokenId}) in your new vault`,
    });
  }
  if (m.hbar > 0n) {
    const hbar = tinybarText(m.hbar);
    calls.push(
      { contractId: m.from.contractId, fn: "withdraw", args: [m.hbar.toString()], gas: WITHDRAW_GAS, label: `Take ${hbar} HBAR out of your old vault` },
      { contractId: m.to.contractId, fn: "deposit", args: [], gas: DEPOSIT_GAS, payableHbar: hbar, label: `Put ${hbar} HBAR into your new vault` },
    );
  }
  for (const { token, units } of m.held) {
    if (units <= 0n) continue;
    const amount = unitsText(units, token.decimals);
    if (!m.canReceive(token.tokenId)) {
      left.push({ tokenId: token.tokenId, symbol: token.symbol, amount });
      continue;
    }
    const address = idToAddress(token.tokenId);
    calls.push(
      {
        contractId: m.from.contractId,
        fn: "withdrawToken",
        args: [address, units.toString()],
        gas: WITHDRAW_TOKEN_GAS,
        label: `Take ${amount} ${token.symbol} out of your old vault`,
      },
      {
        contractId: m.to.contractId,
        fn: "depositToken",
        args: [address, units.toString()],
        gas: CALL_GAS_CAPS.depositToken,
        label: `Put ${amount} ${token.symbol} into your new vault`,
      },
    );
  }
  return { calls, left };
}
