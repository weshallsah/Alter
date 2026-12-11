"use client";

import { useEffect, useState } from "react";
import { browserClient } from "./rpc";

const ONE_MIN = 60_000;

/** The current gas price in wei, from the chain's eth_gasPrice. Shared by every hook that asks; refreshed at most every minute. */
const source = (() => {
  let value: bigint | null = null;
  let at = 0;
  let pending: Promise<bigint | null> | null = null;
  return {
    peek: () => value,
    load(): Promise<bigint | null> {
      if (value !== null && Date.now() - at < ONE_MIN) return Promise.resolve(value);
      pending ??= browserClient()
        .getGasPrice()
        .then((price) => {
          value = price;
          at = Date.now();
          return value;
        })
        .catch(() => value)
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
})();

/** Wei per gas, or null until the RPC answers (the review then shows no fee). */
export function useGasPrice(): bigint | null {
  const [price, setPrice] = useState<bigint | null>(source.peek);
  useEffect(() => {
    let alive = true;
    void source.load().then((v) => alive && v !== null && setPrice(v));
    return () => {
      alive = false;
    };
  }, []);
  return price;
}
