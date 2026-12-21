"use client";
import { useEffect, useRef, useState } from "react";
import { realtimeTicket } from "./client";

export type ChatEvent = {
  type:
    | "message.created"
    | "message.read"
    | "conversation.blocked"
    | "conversation.unblocked";
  conversationId: string;
  [key: string]: unknown;
};
/** "live" = WebSocket connected; "polling" = fallback; "offline" = browser has no network. */
export type RealtimeState = "connecting" | "live" | "polling" | "offline";

const POLL_MS = 8000;
const MAX_BACKOFF_MS = 30000;

/**
 * Opens the chat WebSocket when the API advertises one, otherwise (or when it
 * drops) asks the caller to poll. `onEvent` receives pushed events; `onPoll`
 * is invoked on an interval only while the socket is not live.
 */
export function useChatRealtime(
  enabled: boolean,
  onEvent: (event: ChatEvent) => void,
  onPoll: () => void,
): RealtimeState {
  const [state, setState] = useState<RealtimeState>("connecting");
  const handlers = useRef({ onEvent, onPoll });
  useEffect(() => {
    handlers.current = { onEvent, onPoll };
  });

  useEffect(() => {
    if (!enabled) return;
    let closed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;

    const online = () => typeof navigator === "undefined" || navigator.onLine;
    const startPolling = () => {
      setState(online() ? "polling" : "offline");
      if (poll) return;
      poll = setInterval(() => {
        if (online() && document.visibilityState === "visible")
          handlers.current.onPoll();
      }, POLL_MS);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = undefined;
    };
    const schedule = () => {
      if (closed) return;
      startPolling();
      attempts += 1;
      retry = setTimeout(
        connect,
        Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempts, 5)),
      );
    };
    async function connect() {
      if (closed) return;
      if (!online()) return schedule();
      try {
        const { url, ticket } = await realtimeTicket();
        if (closed) return;
        // No WebSocket configured on the server: poll and stop retrying the handshake.
        if (!url || !ticket || typeof WebSocket === "undefined") {
          startPolling();
          return;
        }
        const target = new URL(url);
        target.searchParams.set("ticket", ticket);
        socket = new WebSocket(target);
        socket.onmessage = (message) => {
          try {
            const data = JSON.parse(String(message.data)) as ChatEvent | { type: "ready" };
            if (data.type === "ready") {
              attempts = 0;
              stopPolling();
              setState("live");
              // Catch up on anything missed while disconnected.
              handlers.current.onPoll();
            } else handlers.current.onEvent(data as ChatEvent);
          } catch {
            /* ignore malformed frames */
          }
        };
        socket.onclose = () => {
          socket = null;
          schedule();
        };
        socket.onerror = () => socket?.close();
      } catch {
        schedule();
      }
    }
    const goOnline = () => {
      if (!socket && !closed) {
        clearTimeout(retry);
        void connect();
      }
    };
    const goOffline = () => setState("offline");
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    void connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      stopPolling();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      socket?.close();
    };
  }, [enabled]);

  return state;
}
