"use client";

import { PencilSimple } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { TokenMark } from "@/components/dashboard/rows";
import { Chip, Money, Tile, TileHead } from "@/components/dashboard/tile";
import { Illustration } from "@/components/illustration";
import { NumberField } from "@/components/number-field";
import { PlaceState } from "@/components/place";
import { SignTray } from "@/components/sign-tray";
import { RollingNumber } from "@/components/rolling-number";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { TrayTrigger, useTray } from "@/components/tray";
import { VaultGate } from "@/components/vault-gate";
import { shortAddress } from "@/lib/address";
import { api } from "@/lib/client";
import { loadDemoTokens, type DemoToken } from "@/lib/demo-tokens";
import { useAdvanced } from "@/lib/advanced";
import { usdOf } from "@/lib/money";
import { useUsdRate } from "@/lib/usd";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import type { Call, Charter, VaultView } from "@/lib/types";
import { TestStockTag } from "@/components/disclaimers";
import { ethText, parseEth, pauseCall } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";

export type CharterInput = Pick<Charter, "allowedTokens" | "bannedTokens" | "maxTradeAmount" | "dailyCapAmount" | "maxSlippageBps" | "statement">;

export const inputOf = (c: Charter): CharterInput => ({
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
    return error ? <PlaceState illustration="error" title="Your charter could not be read just now." hint={error} /> : <CharterSkeleton />;
  }
  if (charter === null) return <PlaceState illustration="charter" title="No charter saved for this vault yet." hint="It is written when you arm your first habit." />;
  return <CharterBody view={view} charter={charter} reload={load} />;
}

/** Names for the stocks on the lists: the vault's allowed ones, plus Alter's test stocks, so a stock that is only banned still reads as tAAPL and not as an address. */
export function useStockNames(view: VaultView | null | undefined): { symbols: Map<string, string>; demo: DemoToken[] } {
  const [demo, setDemo] = useState<DemoToken[]>([]);
  useEffect(() => {
    let live = true;
    loadDemoTokens().then((t) => live && setDemo(t));
    return () => {
      live = false;
    };
  }, []);
  const symbols = new Map<string, string>();
  for (const t of demo) symbols.set(t.address.toLowerCase(), t.symbol);
  for (const t of view?.allowlist ?? []) symbols.set(t.tokenId, t.symbol);
  return { symbols, demo };
}

function CharterBody({ view, charter, reload }: { view: VaultView; charter: Charter; reload: () => Promise<void> }) {
  const advanced = useAdvanced();
  const rate = useUsdRate();
  const { symbols, demo } = useStockNames(view);
  const drift = view.perTradeLimit !== charter.maxTradeAmount || view.dailyCap !== charter.dailyCapAmount;
  const tile = { charter, reload };

  return (
    <div data-wide className="flex flex-col gap-4 md:grid md:grid-cols-2 lg:grid-cols-3">
      <EditTile {...tile} index={0} label="Per-trade limit" editor={(draft) => <AmountEditor draft={draft} field="maxTradeAmount" label="Per-trade limit" />}>
        <Money usd={usdOf(charter.maxTradeAmount, rate)} hero={`${ethText(charter.maxTradeAmount)} ETH`} sub="a trade" eth={`${ethText(charter.maxTradeAmount)} ETH a trade`} />
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Anything bigger waits for your signature.</p>
      </EditTile>
      <EditTile {...tile} index={1} label="Daily cap" editor={(draft) => <AmountEditor draft={draft} field="dailyCapAmount" label="Daily cap" />}>
        <Money usd={usdOf(charter.dailyCapAmount, rate)} hero={`${ethText(charter.dailyCapAmount)} ETH`} sub="a day" eth={`${ethText(charter.dailyCapAmount)} ETH a day`} />
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Resets at midnight UTC.</p>
      </EditTile>
      <PauseTile view={view} index={2} />
      <EditTile {...tile} index={3} label="Allowed stocks" editor={(draft) => <TokenEditor draft={draft} field="allowedTokens" other="bannedTokens" symbols={symbols} suggest={demo} />}>
        <TokenLogos ids={charter.allowedTokens} symbols={symbols} none="No stock yet, so Alter buys nothing." />
      </EditTile>
      <EditTile {...tile} index={4} label="Banned stocks" editor={(draft) => <TokenEditor draft={draft} field="bannedTokens" other="allowedTokens" symbols={symbols} suggest={demo} />}>
        <TokenLogos ids={charter.bannedTokens} symbols={symbols} none="None. Only the allowed list counts." />
      </EditTile>
      <EditTile {...tile} index={5} label="Max slippage" editor={(draft) => <SlippageEditor draft={draft} />}>
        <p className="money text-[44px] leading-[50px] text-ink">
          <RollingNumber value={`${charter.maxSlippageBps / 100}%`} />
        </p>
        <p className="mt-1 text-[15px] leading-5 text-sub">Most a price may move</p>
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Alter skips a trade whose price moves more.</p>
      </EditTile>

      <Tile index={6} label="In your words" className="md:col-span-2">
        <Illustration name="charter" size={96} className="absolute top-4 right-4 md:top-5 md:right-6" />
        <TileHead title="In your words" serif className="pr-28">
          {advanced ? <Chip>Version {charter.version}</Chip> : null}
        </TileHead>
        <p className="mt-4 max-w-[720px] pr-20 md:pr-28 text-[22px] leading-[1.4] tracking-[-0.015em] text-pretty text-ink">{charterWords(charter, symbols)}</p>
        {drift ? (
          <p className="mt-4 text-[13px] leading-[1.4] text-sub">
            Your vault enforces {ethText(view.perTradeLimit)} ETH per trade and {ethText(view.dailyCap)} ETH a day.
          </p>
        ) : null}
      </Tile>
      <EditTile {...tile} index={7} label="Statement" title="Your note" editor={(draft) => <StatementEditor draft={draft} />}>
        <p className="line-clamp-5 text-[15px] leading-[1.45] text-pretty text-ink">{charter.statement}</p>
        <p className="mt-4 text-[13px] leading-[18px] text-sub">Written for people. Code never reads it.</p>
      </EditTile>
    </div>
  );
}

/** Token logos with their symbols, or one plain line when the list is empty. */
export function TokenLogos({ ids, symbols, none }: { ids: string[]; symbols: Map<string, string>; none: string }) {
  if (!ids.length) return <p className="text-[15px] leading-[1.4] text-sub">{none}</p>;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-4">
      {ids.map((id) => {
        const symbol = symbols.get(id);
        return (
          <li key={id} className="flex items-center gap-3">
            <TokenMark symbol={symbol ?? ""} tokenId={id} />
            <span className="flex flex-col">
              <span className="text-[16px] leading-5 font-medium text-ink">{symbol ?? "Stock"}<TestStockTag symbol={symbol} className="text-[13px]" /></span>
              <span className="text-[13px] leading-[18px] text-sub tabular-nums" title={id}>{shortAddress(id)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The Charter in one plain sentence, from its live numbers, so it can never go stale. */
export function charterWords(c: Pick<Charter, "maxTradeAmount" | "dailyCapAmount" | "allowedTokens" | "bannedTokens">, symbols: Map<string, string>): string {
  const name = (id: string) => symbols.get(id) ?? id;
  const list = (ids: string[]) => (ids.length < 2 ? ids.map(name).join("") : `${ids.slice(0, -1).map(name).join(", ")} and ${name(ids[ids.length - 1]!)}`);
  const per = ethText(c.maxTradeAmount);
  const tokens = c.allowedTokens.length ? `, only ${list(c.allowedTokens)}` : ", but no stock is allowed yet";
  const banned = c.bannedTokens.length ? ` Never ${list(c.bannedTokens)}.` : "";
  return `Alter buys up to ${per} ETH a trade and ${ethText(c.dailyCapAmount)} ETH a day${tokens}. Anything over ${per} ETH waits for you to sign.${banned}`;
}

/** What each editor reads and writes; `error` is the form step's reserved line. */
export interface Draft {
  value: CharterInput;
  set: (patch: Partial<CharterInput>) => void;
  text: string;
  setText: (t: string) => void;
  invalid: boolean;
}

export type Editor = (draft: Draft) => ReactNode;

/** One Charter field as a tile; its pencil opens a dialog: edit → review the calls → sign → saved. */
function EditTile({
  label,
  title = label,
  index,
  charter,
  reload,
  editor,
  children,
}: {
  label: string;
  title?: string;
  index: number;
  charter: Charter;
  reload: () => Promise<void>;
  editor: Editor;
  children: ReactNode;
}) {
  return (
    <Tile index={index} label={title} className="flex flex-col">
      <TileHead title={title}>
        <CharterEdit label={label} charter={charter} reload={reload} editor={editor} />
      </TileHead>
      <div className="mt-5 flex-1">{children}</div>
    </Tile>
  );
}

/** The pencil for one Charter field and the dialog it opens: edit → review the calls → sign → saved. The chat's Charter block uses it too. */
export function CharterEdit({
  label,
  charter,
  reload,
  editor,
  start,
  onSaved,
}: {
  label: string;
  charter: Charter;
  reload: () => Promise<void>;
  editor: Editor;
  /** A proposed change to open the form with (the coach's fix), instead of the saved Charter. */
  start?: Partial<CharterInput>;
  onSaved?: () => void;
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
      const opened = { ...charter, ...start };
      setValue(inputOf(opened));
      setText(initialText(label, opened));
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
    <>
      <TrayTrigger
        tray={tray}
        radius={22}
        surfaceClassName="bg-bg group-hover:bg-tile-hi"
        className="flex size-11 items-center justify-center text-ink"
        aria-label={`Edit ${field}`}
      >
        <PencilSimple size={20} aria-hidden="true" />
      </TrayTrigger>
      <SignTray
        tray={tray}
        form={{ title: label, content: editor(draft), next }}
        formError={error}
        reviewTitle="Review change"
        illustration="charter"
        emptyNote="Nothing for your wallet to sign: this lives in your Charter only."
        plan={async () => (await api<{ calls: Call[] }>("/charter/prepare", "POST", draftRef.current)).calls}
        commit={async (txIds) => {
          await api("/charter", "POST", { ...draftRef.current, txIds });
          await api("/wallet/refresh", "POST");
          await Promise.all([reload(), vault.refresh()]);
          onSaved?.();
        }}
        done={{ title: "Charter saved", text: `Your ${field} is updated.`, toast: `Charter saved: ${field} updated.` }}
      />
    </>
  );
}

function initialText(label: string, c: Charter): string {
  if (label === "Per-trade limit") return ethText(c.maxTradeAmount);
  if (label === "Daily cap") return ethText(c.dailyCapAmount);
  if (label === "Max slippage") return String(c.maxSlippageBps / 100);
  if (label === "Statement") return c.statement;
  return "";
}

/** The edited Charter, or a plain-words reason it cannot be saved. */
function readDraft(label: string, v: CharterInput, text: string): CharterInput | string {
  if (label === "Per-trade limit" || label === "Daily cap") {
    const p = parseEth(text);
    if ("error" in p) return p.error;
    const next = label === "Per-trade limit" ? { ...v, maxTradeAmount: p.value } : { ...v, dailyCapAmount: p.value };
    if (next.maxTradeAmount > next.dailyCapAmount) return `The per-trade limit cannot be above the daily cap (${ethText(next.dailyCapAmount)} ETH).`;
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
  if (text.trim()) return "Add the stock you typed, or clear the field.";
  return v;
}

function sameCharter(a: CharterInput, b: CharterInput): boolean {
  const key = (c: CharterInput) => JSON.stringify({ ...c, allowedTokens: [...c.allowedTokens].sort(), bannedTokens: [...c.bannedTokens].sort() });
  return key(a) === key(b);
}

export function AmountEditor({ draft, label }: { draft: Draft; field: "maxTradeAmount" | "dailyCapAmount"; label: string }) {
  return <NumberField label={label} unit="ETH" value={draft.text} onChange={draft.setText} invalid={draft.invalid} />;
}

export function SlippageEditor({ draft }: { draft: Draft }) {
  return (
    <NumberField
      label="Max slippage"
      unit="%"
      value={draft.text}
      onChange={draft.setText}
      invalid={draft.invalid}
      hint="Alter skips a trade whose expected price moves more than this."
    />
  );
}

function StatementEditor({ draft }: { draft: Draft }) {
  return (
    <label className="block rounded-[16px] bg-field px-4 pt-3 pb-3 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ink">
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

export function TokenEditor({
  draft,
  field,
  other,
  symbols,
  suggest = [],
}: {
  draft: Draft;
  field: "allowedTokens" | "bannedTokens";
  other: "allowedTokens" | "bannedTokens";
  symbols: Map<string, string>;
  /** Alter's test stocks: one tap adds one, so nobody has to paste an address. */
  suggest?: DemoToken[];
}) {
  const list = draft.value[field];
  const [hint, setHint] = useState<string | null>(null);

  function add() {
    const id = draft.text.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(id)) return setHint("A stock address is 0x followed by 40 hex digits.");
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
              <button
                type="button"
                className="icon-btn !size-7 !bg-transparent hover:!bg-chip-hi"
                aria-label={`Remove ${symbols.get(id) ?? id}`}
                onClick={() => draft.set({ [field]: list.filter((t) => t !== id) })}
              >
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
      {suggest.filter((t) => !list.includes(t.address) && !draft.value[other].includes(t.address)).length ? (
        <ul aria-label="Add a test stock" className="mt-4 flex flex-wrap gap-2">
          {suggest
            .filter((t) => !list.includes(t.address) && !draft.value[other].includes(t.address))
            .map((t) => (
              <li key={t.address}>
                <button type="button" className="btn h-9 bg-chip px-3.5 text-[14px] text-ink hover:bg-chip-hi" onClick={() => draft.set({ [field]: [...list, t.address] })}>
                  + {t.symbol}
                </button>
              </li>
            ))}
        </ul>
      ) : null}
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
          placeholder="0x…"
          aria-label="Stock address to add"
          spellCheck={false}
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-[12px] bg-field px-3.5 font-mono text-[14px] text-ink outline-none placeholder:text-grey focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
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

function PauseTile({ view, index }: { view: VaultView; index: number }) {
  const paused = view.paused;
  return (
    <Tile index={index} label="Trading" className="flex flex-col">
      <TileHead title="Trading">
        <Chip>
          <span aria-hidden="true" className={cx("size-2 rounded-full", paused ? "bg-sub" : "bg-allow")} />
          {paused ? "Paused" : "Live"}
        </Chip>
      </TileHead>
      <div className="mt-5 flex flex-1 items-center gap-3">
        <Avatar agent size={44} />
        <div>
          <p className="text-[17px] leading-6 font-medium text-ink">{paused ? "Alter is paused" : "Alter is trading"}</p>
          <p className="text-[13px] leading-[18px] text-sub">{paused ? "Nothing trades until you resume." : "Inside these limits, on its own."}</p>
        </div>
      </div>
      <PauseButton view={view} className="mt-6" />
    </Tile>
  );
}

/** Pause or Resume and the setPaused review it opens. The chat's vault block uses it too. */
export function PauseButton({ view, className }: { view: VaultView; className?: string }) {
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
    <>
      <TrayTrigger
        tray={tray}
        radius={28}
        className={cx("pill w-full", paused ? "text-on-primary" : "text-ink", className)}
        surfaceClassName={paused ? "bg-primary group-hover:bg-primary-hi" : "bg-tile-hi group-hover:bg-line"}
      >
        {paused ? "Resume" : "Pause"}
      </TrayTrigger>
      <SignTray
        tray={tray}
        reviewTitle={target ? "Pause Alter" : "Resume Alter"}
        illustration="charter"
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
    </>
  );
}

function CharterSkeleton() {
  return (
    <Loading label="Loading your charter" data-wide className="flex flex-col gap-4 md:grid md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="tile">
          <Skeleton width={140} height={18} radius={6} />
          <Skeleton className="mt-6" width={150} height={44} radius={10} />
          <Skeleton className="mt-3" width={110} height={12} radius={4} />
        </div>
      ))}
    </Loading>
  );
}
