import { api } from "../client";
import type { Vault } from "../types";

/** Tells the api about the vault the owner just deployed; the api checks it on chain (owner, agent, router, weth) before saving. Kept to one call so the route or body is easy to adjust. */
export async function registerVault(vaultAddress: string, txHash: string): Promise<Vault> {
  const r = await api<{ vault: Vault }>("/vault/register", "POST", { vaultAddress, txHash });
  return r.vault;
}
