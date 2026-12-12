import type { VaultDeployArgs } from "./backend";
import { V2_ROUTER_ADDRESS, WETH_ADDRESS } from "./config";
import { ethToWei } from "./encode";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface VaultDeployInput {
  /** The worker agent that may trade inside the limits (from /status). */
  agent: string | null | undefined;
  perTradeEth: string;
  dailyEth: string;
  router?: string;
  weth?: string;
}

/** The constructor arguments (except owner_, which the wallet fills with the connected account), checked before the wallet is asked anything. */
export function vaultDeployArgs(input: VaultDeployInput): VaultDeployArgs {
  const router = input.router ?? V2_ROUTER_ADDRESS;
  const weth = input.weth ?? WETH_ADDRESS;
  if (!input.agent || !ADDRESS.test(input.agent)) throw new Error("Alter's agent account isn't available yet, so no vault was made. Try again in a moment.");
  if (!router || !ADDRESS.test(router)) throw new Error("The trade router isn't configured on this server (NEXT_PUBLIC_V2_ROUTER), so no vault was made.");
  if (!ADDRESS.test(weth)) throw new Error("The WETH address is not valid, so no vault was made.");
  const perTradeLimit = ethToWei(input.perTradeEth);
  const dailyCap = ethToWei(input.dailyEth);
  if (perTradeLimit <= 0n) throw new Error("The per-trade limit must be above 0.");
  if (dailyCap < perTradeLimit) throw new Error("The daily cap must be at least the per-trade limit.");
  return {
    agent: input.agent.toLowerCase() as `0x${string}`,
    router: router.toLowerCase() as `0x${string}`,
    weth: weth.toLowerCase() as `0x${string}`,
    perTradeLimit,
    dailyCap,
  };
}
