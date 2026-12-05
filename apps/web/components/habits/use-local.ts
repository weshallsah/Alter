"use client";

import { useCallback, useEffect, useState } from "react";

const EVENT = "alter:local";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** A JSON value in localStorage, shared by every component that reads the same key. Starts at `fallback` until mounted. */
export function useLocal<T>(key: string, fallback: T): [T, (next: (prev: T) => T) => void] {
  const [value, setValue] = useState<T>(fallback);

  useEffect(() => {
    setValue(read(key, fallback));
    const sync = (e: Event) => {
      if ((e as CustomEvent<string>).detail === key || (e as StorageEvent).key === key) setValue(read(key, fallback));
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [key]);

  const update = useCallback(
    (next: (prev: T) => T) => {
      const value = next(read(key, fallback));
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {}
      setValue(value);
      window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
    },
    [key],
  );

  return [value, update];
}
