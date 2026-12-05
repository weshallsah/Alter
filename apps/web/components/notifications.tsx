"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { When } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { arrived, noticesFrom, unseen, type Notice, type NoticeSources } from "@/lib/notify";

const SEEN_KEY = "alter.notices.seenAt";
const BROWSER_KEY = "alter.notices.browser";
const TOAST_MS = 8000;

const tone: Record<Notice["kind"], string> = {
  approval: "border-ask bg-ask/10",
  suggestion: "border-ask/60 bg-card",
  refusal: "border-refuse/60 bg-card",
};

function readNumber(key: string): number {
  if (typeof window === "undefined") return 0;
  const n = Number(window.localStorage.getItem(key));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Toasts and a badge for a new approval request, a new suggestion and a refusal.
 * Browser notifications are off until the owner turns them on here; permission is
 * asked only then.
 */
export function Notifications({ sources }: { sources: NoticeSources }) {
  const notices = useMemo(() => noticesFrom(sources), [sources]);
  const loaded = sources.approvals !== null && sources.proposals !== null && sources.decisions !== null;

  const [seenAt, setSeenAt] = useState(0);
  const [browser, setBrowser] = useState(false);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState<Notice[]>([]);
  const [permissionNote, setPermissionNote] = useState<string | null>(null);
  const previous = useRef<Set<string> | null>(null);

  useEffect(() => {
    // First visit: everything already there counts as seen, so the badge starts at 0.
    const stored = readNumber(SEEN_KEY);
    if (stored === 0) window.localStorage.setItem(SEEN_KEY, String(Date.now()));
    setSeenAt(stored || Date.now());
    setBrowser(window.localStorage.getItem(BROWSER_KEY) === "1" && "Notification" in window && Notification.permission === "granted");
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const fresh = arrived(previous.current, notices);
    previous.current = new Set(notices.map((n) => n.key));
    if (fresh.length === 0) return;
    setToasts((t) => [...fresh, ...t].slice(0, 4));
    for (const n of fresh) setTimeout(() => setToasts((t) => t.filter((x) => x.key !== n.key)), TOAST_MS);
    if (browser && "Notification" in window && Notification.permission === "granted") {
      for (const n of fresh) new Notification(`Alter: ${n.title}`, { body: n.body, tag: n.key });
    }
  }, [notices, loaded, browser]);

  const count = unseen(notices, seenAt).length;

  const toggleOpen = () => {
    if (!open) {
      const now = Date.now();
      window.localStorage.setItem(SEEN_KEY, String(now));
      setSeenAt(now);
    }
    setOpen(!open);
  };

  const toggleBrowser = async () => {
    setPermissionNote(null);
    if (browser) {
      window.localStorage.setItem(BROWSER_KEY, "0");
      setBrowser(false);
      return;
    }
    if (!("Notification" in window)) {
      setPermissionNote("This browser does not support notifications.");
      return;
    }
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") {
      setPermissionNote("The browser did not allow notifications. You can allow them in the site settings.");
      return;
    }
    window.localStorage.setItem(BROWSER_KEY, "1");
    setBrowser(true);
  };

  return (
    <>
      <div className="relative">
        <Button variant="outline" size="sm" onClick={toggleOpen} aria-expanded={open} aria-label={`Notifications, ${count} new`}>
          Notifications
          {count > 0 && <span className="bg-refuse ml-1.5 rounded-full px-1.5 text-xs font-semibold text-white tabular-nums">{count}</span>}
        </Button>
        {open && (
          <div className="bg-card absolute right-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-2 rounded-md border p-3 shadow-lg">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={browser} onChange={() => void toggleBrowser()} />
              Also show notifications from my browser (off unless you turn this on)
            </label>
            {permissionNote && <p className="text-refuse text-xs">{permissionNote}</p>}
            {!loaded && <p className="text-muted-foreground text-sm">Loading…</p>}
            {loaded && notices.length === 0 && <p className="text-muted-foreground text-sm">All clear: no approval requests, suggestions or recent refusals.</p>}
            <ul className="max-h-80 space-y-1.5 overflow-y-auto">
              {notices.map((n) => (
                <li key={n.key}>
                  <a href={n.href} onClick={() => setOpen(false)} className={`block rounded border px-2 py-1.5 text-sm hover:underline ${tone[n.kind]}`}>
                    <span className="font-medium">{n.title}</span> <When iso={n.at} className="text-muted-foreground text-xs" />
                    <span className="block text-xs">{n.body}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="fixed top-16 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((n) => (
          <div key={n.key} className={`rounded-md border-2 px-3 py-2 text-sm shadow-lg ${tone[n.kind]}`}>
            <div className="flex items-start justify-between gap-2">
              <a href={n.href} className="font-medium hover:underline">
                {n.title}
              </a>
              <button className="text-muted-foreground -m-2 min-h-10 min-w-10 text-sm" aria-label="Dismiss" onClick={() => setToasts((t) => t.filter((x) => x.key !== n.key))}>
                ✕
              </button>
            </div>
            <p className="text-xs">{n.body}</p>
          </div>
        ))}
      </div>
    </>
  );
}
