/** Orders poll answers: an older answer never lands after a newer one, and a timer tick skips while one is out. */
export interface PollGate {
  /** A ticket for a new request, or null when `tick` and a request is already out. */
  start(tick?: boolean): number | null;
  /** True when this answer may be applied: it is current and nothing newer has landed. */
  finish(ticket: number): boolean;
  /** Drops every answer still out, for a new path or account. */
  reset(): void;
}

export function createPollGate(): PollGate {
  let issued = 0;
  let landed = 0;
  const out = new Set<number>();
  return {
    start(tick = false) {
      if (tick && out.size > 0) return null;
      out.add(++issued);
      return issued;
    },
    finish(ticket) {
      if (!out.delete(ticket) || ticket <= landed) return false;
      landed = ticket;
      return true;
    },
    reset() {
      out.clear();
      landed = issued;
    },
  };
}
