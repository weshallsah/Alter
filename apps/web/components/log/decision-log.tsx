"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PlaceState } from "@/components/place";
import { SkeletonRow } from "@/components/skeleton";
import { api, timeAgo } from "@/lib/client";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import type { ApprovalRow, DecisionRow } from "@/lib/types";
import { hbarText, txUrl } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";

const POLL_MS = 4000;

/** The rule a refusal names, in plain words. Names come from packages/core evaluate.ts. */
const RULE_WORDS: Record<string, string> = {
  paused: "vault paused",
  token_banned: "token banned",
  token_allowlisted: "token not allowed",
  slippage: "slippage too high",
  daily_cap: "daily cap reached",
  per_trade_limit: "over the per-trade limit",
};
export const ruleWords = (rule: string | null) => (rule ? (RULE_WORDS[rule] ?? rule.replaceAll("_", " ")) : "a rule failed");

type Tone = "allow" | "asked" | "refuse" | "muted";

interface Entry {
  key: string;
  at: string;
  title: string;
  tone: Tone;
  what: string;
  sentence: string;
  links: { href: string; label: string }[];
}

const TONE_DOT: Record<Tone, string> = { allow: "bg-allow", asked: "bg-asked", refuse: "bg-refuse", muted: "bg-grey" };

const tradeWords = (i: { amountIn: number; tokenOut: string; tokenOutSymbol: string | null }) =>
  `Buy ${i.tokenOutSymbol ?? i.tokenOut} with ${hbarText(i.amountIn)} HBAR`;

function fromDecision(d: DecisionRow): Entry {
  const [title, tone]: [string, Tone] =
    d.event === "approved"
      ? ["Asked, you signed", "asked"]
      : d.event === "rejected"
        ? ["Asked, you rejected", "muted"]
        : d.verdict === "allow"
          ? ["Allowed", "allow"]
          : d.verdict === "ask"
            ? ["Asked", "asked"]
            : [`Refused: ${ruleWords(d.failedCheck)}`, "refuse"];
  const links: Entry["links"] = [];
  if (d.hcsUrl && d.hcsSequence !== null) links.push({ href: d.hcsUrl, label: `HCS message ${d.hcsSequence}` });
  if (d.txUrl) links.push({ href: d.txUrl, label: "Trade" });
  return { key: `d-${d.id}`, at: d.createdAt, title, tone, what: tradeWords(d.intent), sentence: d.card.sentence, links };
}

/** An answer the worker has not written to HCS yet: shown now, replaced by its decision once logged. */
function fromAnswer(a: ApprovalRow): Entry {
  const signed = a.status === "approved";
  return {
    key: `a-${a.id}`,
    at: a.decidedAt ?? a.createdAt,
    title: signed ? "Asked, you signed" : "Asked, you rejected",
    tone: signed ? "asked" : "muted",
    what: `${tradeWords(a.intent)} · ${signed ? "waiting for Hedera to run it" : "being written to the log"}`,
    sentence: a.card.sentence,
    links: signed && a.txId ? [{ href: txUrl(a.txId), label: "Your signature" }] : [],
  };
}

interface LogData {
  decisions: DecisionRow[];
  answers: ApprovalRow[];
}

/** Every decision for the signed-in owner's vault, newest first, polled; new rows slide in at the top. */
export function DecisionLog({ limit = 50 }: { limit?: number }) {
  const vault = useVaultState();
  const [data, setData] = useState<LogData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const live = useRef(true);

  const load = useCallback(async () => {
    try {
      const [d, a] = await Promise.all([
        api<{ decisions: DecisionRow[] }>(`/decisions?limit=${limit}`),
        api<{ approvals: ApprovalRow[] }>("/approvals?status=all"),
      ]);
      if (!live.current) return;
      setData({ decisions: d.decisions, answers: a.approvals.filter((x) => x.status !== "pending" && !x.loggedAt) });
      setError(null);
    } catch (err) {
      if (live.current) setError((err as Error).message);
    }
  }, [limit]);

  useEffect(() => {
    live.current = true;
    if (!vault.hasVault) return;
    void load();
    const t = setInterval(() => {
      void load();
      setTick((n) => n + 1);
    }, POLL_MS);
    return () => {
      live.current = false;
      clearInterval(t);
    };
  }, [vault.hasVault, load]);

  if (!vault.checked) return <LogSkeleton />;
  if (!vault.signedIn) return <PlaceState art="tablet" artWidth={260} title="Connect a wallet to see your log." />;
  if (!vault.hasVault) return <PlaceState art="tablet" artWidth={260} title="No decisions yet." hint="Your log starts when you arm your first habit." />;
  if (!data) return error ? <PlaceState art="tablet" artWidth={260} title="The log could not be read just now." hint={error} /> : <LogSkeleton />;

  const entries = [...data.answers.map(fromAnswer), ...data.decisions.map(fromDecision)].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  const revoked = vault.view !== null && vault.view.agent === null;

  if (!entries.length && !revoked) {
    return <PlaceState art="tablet" artWidth={260} title="No decisions yet." hint="Allowed, asked and refused trades appear here, newest first." />;
  }

  return (
    <ol aria-label="Decisions, newest first" aria-live="polite" aria-relevant="additions">
      <AnimatePresence initial={false}>
        {revoked ? (
          <LogRow
            key="revoked"
            entry={{
              key: "revoked",
              at: "",
              title: "Agent revoked",
              tone: "muted",
              what: "Nothing can trade from your vault until you hand the key back.",
              sentence: "",
              links: vault.view ? [{ href: vault.view.url, label: "Vault" }] : [],
            }}
          />
        ) : null}
        {entries.map((e) => (
          <LogRow key={e.key} entry={e} />
        ))}
      </AnimatePresence>
    </ol>
  );
}

function LogRow({ entry }: { entry: Entry }) {
  const reduce = useReducedMotion();
  return (
    <motion.li
      layout="position"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: -14 }}
      animate={{ opacity: 1, y: 0, transition: spring }}
      exit={{ opacity: 0, transition: exitFast }}
      transition={spring}
      data-entry={entry.key}
      className="flex gap-3.5 border-b border-hair py-4 last:border-b-0"
    >
      <span aria-hidden="true" className={cx("mt-[7px] size-2 flex-none rounded-full", TONE_DOT[entry.tone])} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-4">
          <p className="min-w-0 text-[15px] leading-5 font-medium tracking-[-0.01em] text-ink">{entry.title}</p>
          {entry.at ? (
            <time dateTime={entry.at} className="flex-none text-[13px] leading-4 text-sub tabular-nums">
              {timeAgo(entry.at)}
            </time>
          ) : null}
        </div>
        <p className="mt-0.5 text-[14px] leading-[1.4] text-text2">{entry.what}</p>
        {entry.sentence ? <p className="mt-0.5 truncate text-[13px] leading-[1.4] text-sub">{entry.sentence}</p> : null}
        {entry.links.length ? (
          <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {entry.links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="more rounded font-mono text-[12.5px]">
                {l.label} <span aria-hidden="true">›</span>
              </a>
            ))}
          </p>
        ) : null}
      </div>
    </motion.li>
  );
}

function LogSkeleton() {
  return (
    <div role="status" aria-label="Loading the log">
      {Array.from({ length: 4 }, (_, i) => (
        <SkeletonRow key={i} />
      ))}
    </div>
  );
}
