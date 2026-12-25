"use client";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Unread notification count for the header bell. Same shape as the chat
 * badge in lib/chat/unread.ts: one shared poller (however many bells are
 * mounted) calls GET /api/notifications/unread-count on mount, every
 * NOTIFICATION_POLL_MS while the tab is visible, when the tab becomes
 * visible again, and when the notification page asks for a refresh.
 */
export const NOTIFICATION_POLL_MS = 30_000;
export const NOTIFICATION_REFRESH_EVENT = "reown:notifications-unread-refresh";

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
    const response = await fetch("/api/notifications/unread-count", {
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
  }, NOTIFICATION_POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener(NOTIFICATION_REFRESH_EVENT, refresh);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = undefined;
  generation += 1;
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener(NOTIFICATION_REFRESH_EVENT, refresh);
}

/** Ask mounted badges to re-read the count (e.g. after markRead). */
export function requestNotificationRefresh() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(NOTIFICATION_REFRESH_EVENT));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Live unread count while `enabled` (signed in); 0 otherwise. */
export function useUnreadNotificationCount(enabled: boolean): number {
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
export const notificationLabel = (value: number) => (value > 99 ? "99+" : String(value));
/** Accessible description, e.g. "3 thông báo chưa đọc". */
export const notificationDescription = (value: number) =>
  `${value} thông báo chưa đọc`;
