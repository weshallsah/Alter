import { CALL_GAS_CAPS, CallSchema, type Call } from "@alter/core";
import { describe, expect, it } from "vitest";
import { depositCall, pausedCall, withdrawCall } from "./routes/chat.js";
import { setAgentCall } from "./routes/wallet.js";
import { setLimitsCall, setTokenAllowedCall, type VaultRow } from "./vaults.js";

const vault = { address: "0x00000000000000000000000000000000000a7001" } as VaultRow;
const token = { tokenId: "0x00000000000000000000000000000000000a1001", symbol: "tAAPL" };

describe("the api's own calls", () => {
  const calls: Call[] = [
    setLimitsCall(vault, 2, 10),
    setTokenAllowedCall(vault, token, true),
    setTokenAllowedCall(vault, token, false),
    pausedCall(vault, true),
    withdrawCall(vault, 1),
    depositCall(vault, 1),
    setAgentCall(vault, "0x00000000000000000000000000000000000000aa", "Set agent"),
  ];
  it.each(calls.map((c) => [`${c.fn} (${c.gas})`, c] as const))("%s stays within its gas cap", (_name, call) => {
    expect(call.gas).toBeLessThanOrEqual(CALL_GAS_CAPS[call.fn]);
    expect(CallSchema.safeParse(call).success).toBe(true);
  });
});
