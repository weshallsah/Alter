"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NumberField } from "@/components/number-field";
import { PlaceState } from "@/components/place";
import { SignTray } from "@/components/sign-tray";
import { Skeleton, SkeletonRow } from "@/components/skeleton";
import { TrayTrigger, useTray } from "@/components/tray";
import { VaultGate } from "@/components/vault-gate";
import { api } from "@/lib/client";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import type { Call, Charter, VaultView } from "@/lib/types";
import { hbarText, parseHbar, pauseCall } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";

type CharterInput = Pick<Charter, "allowedTokens" | "bannedTokens" | "maxTradeAmount" | "dailyCapAmount" | "maxSlippageBps" | "statement">;

const inputOf = (c: Charter): CharterInput => ({
  allowedTokens: c.allowedTokens,
  bannedTokens: c.bannedTokens,
  maxTradeAmount: c.maxTradeAmount,
  dailyCapAmount: c.dailyCapAmount,
  maxSlippageBps: c.maxSlippageBps,
  statement: c.statement,
});

export function CharterPlace() {
  return (
    <VaultGate
      art="pool"
      artWidth={260}
      signedOut={{ title: "Connect your wallet to set the rules Alter trades by." }}
      noVault={{ title: "Your charter is written when you arm your first habit.", hint: "Every change is a call your wallet signs." }}
      skeleton={<CharterSkeleton />}
    >
      {(view) => <CharterLoader view={view} />}
    </VaultGate>
  );
}

function CharterLoader({ view }: { view: VaultView }) {
  const [charter, setCharter] = useState<Charter | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setCharter((await api<{ charter: Charter | null }>("/charter")).charter);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (charter === undefined) {
    return error ? <PlaceState art="pool" artWidth={260} title="Your charter could not be read just now." hint={error} /> : <CharterSkeleton />;
  }
  if (charter === null) return <PlaceState art="pool" artWidth={260} title="No charter saved for this vault yet." hint="It is written when you arm your first habit." />;
  return <CharterBody view={view} charter={charter} reload={load} />;
}

function CharterBody({ view, charter, reload }: { view: VaultView; charter: Charter; reload: () => Promise<void> }) {
  const advanced = useAdvanced();
  const symbols = new Map(view.allowlist.map((t) => [t.tokenId, t.symbol]));
  const drift = view.perTradeLimit !== charter.maxTradeAmount || view.dailyCap !== charter.dailyCapAmount;

  return (
    <div>
      <PauseRow view={view} />

      <ul className="mt-8">
        <EditRow
          label="Per-trade limit"
          value={`${hbarText(charter.maxTradeAmount)} HBAR`}
          charter={charter}
          reload={reload}
          editor={(draft) => <AmountEditor draft={draft} field="maxTradeAmount" label="Per-trade limit" />}
        />
        <EditRow
          label="Daily cap"
          value={`${hbarText(charter.dailyCapAmount)} HBAR`}
          charter={charter}
          reload={reload}
          editor={(draft) => <AmountEditor draft={draft} field="dailyCapAmount" label="Daily cap" />}
        />
        <EditRow
          label="Allowed tokens"
          value={tokenList(charter.allowedTokens, symbols)}
          charter={charter}
          reload={reload}
          editor={(draft) => <TokenEditor draft={draft} field="allowedTokens" other="bannedTokens" symbols={symbols} />}
        />
        {advanced ? (
          <>
            <EditRow
              label="Max slippage"
              value={`${charter.maxSlippageBps / 100}%`}
              charter={charter}
              reload={reload}
              editor={(draft) => <SlippageEditor draft={draft} />}
            />
            <EditRow
              label="Banned tokens"
              value={tokenList(charter.bannedTokens, symbols)}
              charter={charter}
              reload={reload}
              editor={(draft) => <TokenEditor draft={draft} field="bannedTokens" other="allowedTokens" symbols={symbols} />}
            />
            <EditRow
              label="Statement"
              value={<span className="line-clamp-2 text-left">{charter.statement}</span>}
              stack
              charter={charter}
              reload={reload}
              editor={(draft) => <StatementEditor draft={draft} />}
            />
          </>
        ) : null}
        <li className="flex min-h-[64px] flex-col justify-center gap-1 border-b border-hair py-3 last:border-b-0">
          <span className="text-[15px] leading-5 tracking-[-0.01em] text-ink">In your words</span>
          <span className="text-[15px] leading-[1.4] tracking-[-0.01em] text-pretty text-sub">{charterWords(charter, symbols)}</span>
        </li>
      </ul>

      {advanced || drift ? (
        <p className="mt-6 text-[13px] leading-[1.4] text-sub">
          {advanced ? `Version ${charter.version}` : null}
          {advanced && drift ? " · " : null}
          {drift ? `Your vault enforces ${hbarText(view.perTradeLimit)} HBAR per trade and ${hbarText(view.dailyCap)} HBAR a day` : null}
        </p>
      ) : null}
    </div>
  );
}

/** The Charter in one plain sentence, from its live numbers, so it can never go stale. */
function charterWords(c: Pick<Charter, "maxTradeAmount" | "dailyCapAmount" | "allowedTokens" | "bannedTokens">, symbols: Map<string, string>): string {
  const name = (id: string) => symbols.get(id) ?? id;
  const list = (ids: string[]) => (ids.length < 2 ? ids.map(name).join("") : `${ids.slice(0, -1).map(name).join(", ")} and ${name(ids[ids.length - 1]!)}`);
  const per = hbarText(c.maxTradeAmount);
  const tokens = c.allowedTokens.length ? `, only ${list(c.allowedTokens)}` : ", but no token is allowed yet";
  const banned = c.bannedTokens.length ? ` Never ${list(c.bannedTokens)}.` : "";
  return `Alter buys up to ${per} HBAR a trade and ${hbarText(c.dailyCapAmount)} HBAR a day${tokens}. Anything over ${per} HBAR waits for you to sign.${banned}`;
}

function tokenList(ids: string[], symbols: Map<string, string>): ReactNode {
  if (!ids.length) return <span className="text-sub">None</span>;
  return ids.map((id) => symbols.get(id) ?? id).join(", ");
}

/** What each editor reads and writes; `error` is the form step's reserved line. */
interface Draft {
  value: CharterInput;
  set: (patch: Partial<CharterInput>) => void;
  text: string;
  setText: (t: string) => void;
  invalid: boolean;
}

type Editor = (draft: Draft) => ReactNode;

/** One Charter field as a row; tapping it grows a tray: edit → review the calls → sign → saved. */
function EditRow({
  label,
  value: shown,
  stack,
  charter,
  reload,
  editor,
}: {
  label: string;
  value: ReactNode;
  stack?: boolean;
  charter: Charter;
  reload: () => Promise<void>;
  editor: Editor;
}) {
  const tray = useTray();
  const vault = useVaultState();
  const [value, setValue] = useState<CharterInput>(() => inputOf(charter));
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // What review and save send; a ref because review starts in the same tick the form validates.
  const draftRef = useRef<CharterInput>(inputOf(charter));
  const field = label.toLowerCase();

  // Each opening starts from the saved Charter.
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setValue(inputOf(charter));
      setText(initialText(label, charter));
      setError(null);
    }
  }

  const draft: Draft = {
    value,
    set: (patch) => {
      setValue((v) => ({ ...v, ...patch }));
      setError(null);
    },
    text,
    setText: (t) => {
      setText(t);
      setError(null);
    },
    invalid: Boolean(error),
  };

  function next(): string | null {
    const result = readDraft(label, value, text);
    if (typeof result === "string") {
      setError(result);
      return result;
    }
    if (sameCharter(result, inputOf(charter))) {
      const words = "Nothing changed.";
      setError(words);
      return words;
    }
    draftRef.current = result;
    setValue(result);
    return null;
  }

  return (
    <li className="border-b border-hair last:border-b-0">
      <TrayTrigger
        tray={tray}
        radius={14}
        surfaceClassName="bg-transparent group-hover:bg-field"
        className="-mx-3 flex w-[calc(100%+24px)] text-left [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
        aria-label={`Edit ${field}`}
      >
        <span className={cx("flex min-h-[64px] gap-x-6 gap-y-1 px-3 py-3", stack ? "flex-col justify-center" : "items-center justify-between")}>
          <span className="min-w-0">
            <span className="block text-[15px] leading-5 tracking-[-0.01em] text-ink">{label}</span>
          </span>
          <span className={cx("flex min-w-0 items-center gap-2 text-[15px] leading-5 text-ink tabular-nums", !stack && "justify-end text-right")}>
            <span className="min-w-0">{shown}</span>
            {stack ? null : (
              <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 flex-none text-grey" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 3.5L10.5 8L6 12.5" />
              </svg>
            )}
          </span>
        </span>
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{ title: label, content: editor(draft), next }}
        formError={error}
        reviewTitle="Review change"
        emptyNote="Nothing for your wallet to sign: this lives in your Charter only."
        plan={async () => (await api<{ calls: Call[] }>("/charter/prepare", "POST", draftRef.current)).calls}
        commit={async (txIds) => {
          await api("/charter", "POST", { ...draftRef.current, txIds });
          await api("/wallet/refresh", "POST");
          await Promise.all([reload(), vault.refresh()]);
        }}
        done={{ title: "Charter saved", text: `Your ${field} is updated.`, toast: `Charter saved: ${field} updated.` }}
      />
    </li>
  );
}

function initialText(label: string, c: Charter): string {
  if (label === "Per-trade limit") return hbarText(c.maxTradeAmount);
  if (label === "Daily cap") return hbarText(c.dailyCapAmount);
  if (label === "Max slippage") return String(c.maxSlippageBps / 100);
  if (label === "Statement") return c.statement;
  return "";
}

/** The edited Charter, or a plain-words reason it cannot be saved. */
function readDraft(label: string, v: CharterInput, text: string): CharterInput | string {
  if (label === "Per-trade limit" || label === "Daily cap") {
    const p = parseHbar(text);
    if ("error" in p) return p.error;
    const next = label === "Per-trade limit" ? { ...v, maxTradeAmount: p.value } : { ...v, dailyCapAmount: p.value };
    if (next.maxTradeAmount > next.dailyCapAmount) return `The per-trade limit cannot be above the daily cap (${hbarText(next.dailyCapAmount)} HBAR).`;
    return next;
  }
  if (label === "Max slippage") {
    const pct = Number(text.trim());
    if (!text.trim() || !Number.isFinite(pct)) return "Type a percent, like 1 or 0.5.";
    const bps = Math.round(pct * 100);
    if (Math.abs(bps - pct * 100) > 1e-6) return "Use at most two decimals.";
    if (bps < 0 || bps > 10_000) return "Between 0 and 100%.";
    return { ...v, maxSlippageBps: bps };
  }
  if (label === "Statement") {
    const s = text.trim();
    if (!s) return "Write at least a few words.";
    if (s.length > 2000) return "Keep it under 2,000 characters.";
    return { ...v, statement: s };
  }
  if (text.trim()) return "Add the token you typed, or clear the field.";
  return v;
}

function sameCharter(a: CharterInput, b: CharterInput): boolean {
  const key = (c: CharterInput) => JSON.stringify({ ...c, allowedTokens: [...c.allowedTokens].sort(), bannedTokens: [...c.bannedTokens].sort() });
  return key(a) === key(b);
}

function AmountEditor({ draft, label }: { draft: Draft; field: "maxTradeAmount" | "dailyCapAmount"; label: string }) {
  return <NumberField label={label} unit="HBAR" value={draft.text} onChange={draft.setText} invalid={draft.invalid} />;
}

function SlippageEditor({ draft }: { draft: Draft }) {
  return <NumberField label="Max slippage" unit="%" value={draft.text} onChange={draft.setText} invalid={draft.invalid} hint="Alter skips a trade whose expected price moves more than this." />;
}

function StatementEditor({ draft }: { draft: Draft }) {
  return (
    <label className="block rounded-[16px] bg-field px-4 pt-3 pb-3 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-accent">
      <span className="block text-[13px] leading-4 text-sub">What the agent may do, in your words. Code never reads it.</span>
      <textarea
        value={draft.text}
        onChange={(e) => draft.setText(e.target.value)}
        rows={4}
        aria-invalid={draft.invalid || undefined}
        className="mt-1.5 block w-full resize-none bg-transparent text-[16px] leading-[1.45] tracking-[-0.01em] text-ink outline-none"
      />
    </label>
  );
}

function TokenEditor({
  draft,
  field,
  other,
  symbols,
}: {
  draft: Draft;
  field: "allowedTokens" | "bannedTokens";
  other: "allowedTokens" | "bannedTokens";
  symbols: Map<string, string>;
}) {
  const list = draft.value[field];
  const [hint, setHint] = useState<string | null>(null);

  function add() {
    const id = draft.text.trim();
    if (!/^0\.0\.\d+$/.test(id)) return setHint("A Hedera token ID looks like 0.0.1183558.");
    if (list.includes(id)) return setHint("Already on the list.");
    if (draft.value[other].includes(id)) return setHint(`It is on the ${other === "allowedTokens" ? "allowed" : "banned"} list; remove it there first.`);
    draft.set({ [field]: [...list, id] });
    draft.setText("");
    setHint(null);
  }

  return (
    <div>
      <ul className="flex min-h-[40px] flex-wrap gap-2">
        <AnimatePresence initial={false} mode="popLayout">
          {list.map((id) => (
            <motion.li
              key={id}
              layout
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1, transition: spring }}
              exit={{ opacity: 0, scale: 0.96, transition: exitFast }}
              className="flex h-9 items-center gap-1.5 rounded-full bg-chip pr-1 pl-3.5"
            >
              <span className="text-[14px] text-ink">{symbols.get(id) ?? <span className="font-mono text-[13px]">{id}</span>}</span>
              <button type="button" className="icon-btn !size-7 !bg-transparent hover:!bg-chip-hi" aria-label={`Remove ${symbols.get(id) ?? id}`} onClick={() => draft.set({ [field]: list.filter((t) => t !== id) })}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="!size-3 text-sub">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </motion.li>
          ))}
          {list.length === 0 ? (
            <motion.li key="none" layout className="flex h-9 items-center text-[15px] text-sub">
              None
            </motion.li>
          ) : null}
        </AnimatePresence>
      </ul>
      <div className="mt-4 flex gap-2">
        <input
          value={draft.text}
          onChange={(e) => {
            draft.setText(e.target.value);
            setHint(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="0.0.1183558"
          aria-label="Token ID to add"
          spellCheck={false}
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-[12px] bg-field px-3.5 font-mono text-[14px] text-ink outline-none placeholder:text-grey focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <button type="button" className="btn h-11 bg-chip text-[15px] text-ink hover:bg-chip-hi" onClick={add}>
          Add
        </button>
      </div>
      <p aria-live="polite" className="mt-2 min-h-[18px] px-1 text-[13px] leading-[18px] text-sub">
        {hint ?? ""}
      </p>
    </div>
  );
}

function PauseRow({ view }: { view: VaultView }) {
  const tray = useTray();
  const vault = useVaultState();
  const paused = view.paused;
  // Frozen while the tray is open, so the review stays the call that was offered.
  const [target, setTarget] = useState(!paused);
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) setTarget(!paused);
  }

  return (
    <section aria-label="Trading" className="flex min-h-[40px] items-center gap-2.5 text-[17px] leading-6 tracking-[-0.01em]">
      <span aria-hidden="true" className={cx("size-2 flex-none rounded-full", paused ? "bg-grey" : "bg-allow")} />
      <p className="text-ink">{paused ? "Alter is paused" : "Alter is trading"}</p>
      <span aria-hidden="true" className="text-grey">
        ·
      </span>
      <TrayTrigger tray={tray} radius={8} className="more -mx-1 rounded px-1" surfaceClassName="bg-transparent">
        {paused ? "Resume" : "Pause"}
      </TrayTrigger>
      <SignTray
        tray={tray}
        reviewTitle={target ? "Pause Alter" : "Resume Alter"}
        reviewNote={target ? "Takes effect on-chain at once. Your funds stay put." : undefined}
        plan={async () => [pauseCall(view.vaultId, target)]}
        commit={async () => {
          await api("/wallet/refresh", "POST");
          await vault.refresh();
        }}
        done={
          target
            ? { title: "Paused", text: "Nothing trades from your vault until you resume.", toast: "Paused. Nothing trades until you resume." }
            : { title: "Resumed", text: "The agent can trade inside your limits again.", toast: "Resumed. The agent trades inside your limits." }
        }
      />
    </section>
  );
}

function CharterSkeleton() {
  return (
    <div role="status" aria-label="Loading your charter">
      <div className="flex h-[40px] items-center">
        <Skeleton className="h-[14px] w-[200px]" radius={5} />
      </div>
      <div className="mt-8">
        {Array.from({ length: 4 }, (_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    </div>
  );
}
