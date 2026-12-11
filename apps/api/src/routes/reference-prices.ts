import { createReferencePriceReader, REFERENCE_LABEL } from "@alter/chain";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";

let live: ReturnType<typeof createReferencePriceReader> | undefined;

/** GET /reference-prices: the real stocks' Chainlink reference prices (Base mainnet, read-only), cached ~60 s. Display only; no session, no key. */
export const referencePriceRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/reference-prices", async () => {
    const read = deps.referencePrices ?? (live ??= createReferencePriceReader());
    return { label: REFERENCE_LABEL, prices: await read() };
  });
};
