export interface Loop {
  /** Stop scheduling ticks and wait for a tick in progress to finish. */
  stop(): Promise<void>;
}

/**
 * Run `tick` every `intervalMs`. Ticks never overlap: a tick that is still
 * running when the next one is due makes that next one skip.
 */
export function startLoop(
  tick: () => Promise<void> | void,
  intervalMs: number,
  onError: (err: unknown) => void = console.error,
): Loop {
  let running: Promise<void> | undefined;

  const timer = setInterval(() => {
    if (running) return;
    running = Promise.resolve()
      .then(tick)
      .catch(onError)
      .finally(() => {
        running = undefined;
      });
  }, intervalMs);

  return {
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}

/** Read WORKER_INTERVAL_MS, falling back to 5 seconds on a missing or bad value. */
export function parseIntervalMs(raw: string | undefined, fallback = 5000): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 100 ? n : fallback;
}
