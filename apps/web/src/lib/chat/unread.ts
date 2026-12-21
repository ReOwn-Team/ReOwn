"use client";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Unread chat count for the header/menu badge.
 *
 * One shared poller (however many badges are mounted) calls the existing
 * GET /api/chat/unread-count: on mount, every POLL_MS while the tab is
 * visible, when the tab becomes visible again, and whenever the chat UI asks
 * for a refresh (after marking a thread read or receiving a message). This
 * deliberately does not open a second WebSocket: production WS is not
 * decided yet, and the chat screen already owns the realtime connection.
 */
export const UNREAD_POLL_MS = 30_000;
export const UNREAD_REFRESH_EVENT = "reown:chat-unread-refresh";

let count = 0;
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let inflight: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function set(next: number) {
  if (next === count) return;
  count = next;
  listeners.forEach((listener) => listener());
}

async function fetchCount(run: number) {
  try {
    const response = await fetch("/api/chat/unread-count", {
      headers: { "X-ReOwn-Client": "web" },
      cache: "no-store",
      credentials: "same-origin",
    });
    if (run !== generation) return;
    if (response.status === 401) {
      // Signed out elsewhere: hide the badge and stop asking until remount.
      set(0);
      stop();
      return;
    }
    if (!response.ok) return;
    const body = (await response.json()) as { unreadCount?: unknown };
    if (run !== generation) return;
    const value = Number(body.unreadCount);
    if (Number.isInteger(value) && value >= 0) set(value);
  } catch {
    // Network hiccup: keep the last known value.
  }
}

function refresh() {
  if (!users || inflight) return;
  const run = generation;
  inflight = fetchCount(run).finally(() => {
    inflight = null;
  });
}

const onVisible = () => {
  if (document.visibilityState === "visible") refresh();
};

function start() {
  generation += 1;
  refresh();
  timer = setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, UNREAD_POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener(UNREAD_REFRESH_EVENT, refresh);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
  generation += 1;
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener(UNREAD_REFRESH_EVENT, refresh);
}

/** Ask mounted badges to re-read the count (e.g. after markRead). */
export function requestUnreadRefresh() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(UNREAD_REFRESH_EVENT));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Live unread count while `enabled` (signed in); 0 otherwise. */
export function useUnreadChatCount(enabled: boolean): number {
  useEffect(() => {
    if (!enabled) return;
    users += 1;
    if (users === 1) start();
    return () => {
      users -= 1;
      if (users === 0) {
        stop();
        set(0);
      }
    };
  }, [enabled]);
  const value = useSyncExternalStore(
    subscribe,
    () => count,
    () => 0,
  );
  return enabled ? value : 0;
}

/** "9+" style label for small badges. */
export const unreadLabel = (value: number) => (value > 99 ? "99+" : String(value));
/** Accessible description, e.g. "3 tin nhắn chưa đọc". */
export const unreadDescription = (value: number) =>
  `${value} tin nhắn chưa đọc`;
