"use client";

import { AnimatePresence, motion } from "motion/react";
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "@/lib/cx";

const MAX_HEIGHT = 200;

export interface ComposerHandle {
  focus: () => void;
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
    /** Shown at the right of the reserved line. */
    aside?: React.ReactNode;
  }
>(function Composer({ streaming, disabled, onSend, onStop, error, onRetry, aside }, ref) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }), []);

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
          "flex items-end gap-2 rounded-[24px] bg-field py-1.5 pr-1.5 pl-[18px] transition-shadow duration-200",
          "has-[textarea:focus-visible]:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--accent)_45%,transparent)]",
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
          className="block min-h-[24px] flex-1 resize-none bg-transparent py-[9px] text-[16px] leading-6 tracking-[-0.01em] text-ink outline-none placeholder:text-grey disabled:cursor-not-allowed"
        />
        <SendStop streaming={streaming} canSend={canSend} onStop={onStop} />
      </form>
      <div className="flex min-h-[30px] items-center justify-between gap-3 px-[18px] pt-1">
        <p aria-live="polite" className="flex min-w-0 items-center gap-2 text-[13px] leading-[1.35] text-refuse">
          {error ? (
            <>
              <span>{error}</span>
              {onRetry ? (
                <button type="button" onClick={onRetry} className="more flex-none rounded px-1 text-[13px]">
                  Try again
                </button>
              ) : null}
            </>
          ) : null}
        </p>
        {aside ? <div className="flex-none">{aside}</div> : null}
      </div>
    </div>
  );
});

const iconMotion = {
  initial: { opacity: 0, scale: 0.6, filter: "blur(3px)" },
  animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
  exit: { opacity: 0, scale: 0.6, filter: "blur(3px)" },
};

function SendStop({ streaming, canSend, onStop }: { streaming: boolean; canSend: boolean; onStop: () => void }) {
  const live = streaming || canSend;
  return (
    <button
      type={streaming ? "button" : "submit"}
      onClick={streaming ? onStop : undefined}
      disabled={!live}
      aria-label={streaming ? "Stop answering" : "Send"}
      className={cx(
        "relative flex size-9 flex-none items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-200 active:scale-[0.94]",
        live ? "bg-accent text-on-accent hover:bg-accent-hi" : "bg-chip text-grey",
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {streaming ? (
          <motion.svg key="stop" viewBox="0 0 24 24" className="size-[14px]" fill="currentColor" aria-hidden="true" {...iconMotion}>
            <rect x="5" y="5" width="14" height="14" rx="3" />
          </motion.svg>
        ) : (
          <motion.svg
            key="send"
            viewBox="0 0 24 24"
            className="size-[18px]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            {...iconMotion}
          >
            <path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" />
          </motion.svg>
        )}
      </AnimatePresence>
    </button>
  );
}
