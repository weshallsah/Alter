"use client";

import { ArrowUp, Stop } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/lib/cx";

const MAX_HEIGHT = 200;

export interface ComposerHandle {
  focus: () => void;
  /** Puts text in the field to edit, cursor at the end. */
  fill: (text: string) => void;
}

/** The message field: grows with the text, ⏎ sends, ⇧⏎ breaks the line; the send button becomes stop while Alter answers. */
export const Composer = forwardRef<
  ComposerHandle,
  {
    streaming: boolean;
    disabled?: boolean;
    onSend: (text: string) => void;
    onStop: () => void;
    /** The reserved line under the field: an error in plain words, with an optional action. */
    error?: string | null;
    onRetry?: () => void;
    /** The quiet line shown there when nothing is wrong. */
    note?: ReactNode;
  }
>(function Composer({ streaming, disabled, onSend, onStop, error, onRetry, note }, ref) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => area.current?.focus(),
      fill: (t: string) => {
        setText(t);
        requestAnimationFrame(() => {
          const el = area.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(t.length, t.length);
        });
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, [text]);

  const canSend = !disabled && !streaming && text.trim().length > 0;

  function submit() {
    if (!canSend) return;
    onSend(text);
    setText("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={cx(
          "flex min-h-14 items-end gap-2 rounded-[28px] bg-bg py-2 pr-2 pl-6 shadow-[inset_0_0_0_1px_var(--line)] transition-shadow duration-200",
          "has-[textarea:focus-visible]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ink)_40%,transparent)]",
          disabled && "opacity-60",
        )}
      >
        <textarea
          ref={area}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Message Alter"
          aria-label="Message Alter"
          enterKeyHint="send"
          data-autofocus=""
          className="block min-h-[24px] flex-1 resize-none bg-transparent py-[8px] text-[16px] leading-6 tracking-[-0.01em] text-ink outline-none placeholder:text-sub disabled:cursor-not-allowed"
        />
        <SendStop streaming={streaming} canSend={canSend} onStop={onStop} />
      </form>
      <p aria-live="polite" className={cx("flex min-h-9 items-center justify-center gap-1.5 px-6 text-center text-[13px] leading-[1.35]", error ? "text-refuse" : "text-sub")}>
        {error ? (
          <>
            <span>{error}</span>
            {onRetry ? (
              <button type="button" onClick={onRetry} className="more flex-none rounded px-1 text-[13px]">
                Try again
              </button>
            ) : null}
          </>
        ) : (
          note
        )}
      </p>
    </div>
  );
});

const iconMotion = {
  initial: { opacity: 0, scale: 0.8 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.8 },
};

/** Black once there is something to send (or to stop); grey while the field is empty. */
function SendStop({ streaming, canSend, onStop }: { streaming: boolean; canSend: boolean; onStop: () => void }) {
  const live = streaming || canSend;
  return (
    <button
      type={streaming ? "button" : "submit"}
      onClick={streaming ? onStop : undefined}
      disabled={!live}
      aria-label={streaming ? "Stop answering" : "Send"}
      className={cx(
        "relative flex size-10 flex-none items-center justify-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[0.94]",
        live ? "bg-primary text-on-primary hover:bg-primary-hi" : "bg-tile-hi text-sub",
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {streaming ? (
          <motion.span key="stop" className="flex" aria-hidden="true" {...iconMotion}>
            <Stop size={14} weight="fill" />
          </motion.span>
        ) : (
          <motion.span key="send" className="flex" aria-hidden="true" {...iconMotion}>
            <ArrowUp size={18} weight="bold" />
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}
