import type { AgentEvent } from "@alter/core";

type Kind = AgentEvent["kind"];
type DetailOf<K extends Kind> = Extract<AgentEvent, { kind: K }>["detail"];

/** One agent event with sensible defaults, for tests. */
export function ev<K extends Kind>(id: number, kind: K, detail: DetailOf<K>, extra: Partial<Omit<AgentEvent, "kind" | "detail">> = {}): Extract<AgentEvent, { kind: K }> {
  return {
    id,
    at: new Date(Date.UTC(2026, 11, 5, 12, 0, 0) + id * 1000).toISOString(),
    tickId: "aaaaaaaa-0000-4000-8000-000000000001",
    scope: "owner",
    vault: "0x00000000000000000000000000000000006ad3a8",
    cardId: null,
    status: "ok",
    ms: 12,
    ...extra,
    kind,
    detail,
  } as Extract<AgentEvent, { kind: K }>;
}

export const SAUCE = "0x0000000000000000000000000000000000120f46";
