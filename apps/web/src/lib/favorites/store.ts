"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ApiRequestError } from "@/lib/api/json-request";
import { realProductId } from "@/lib/products/client";
import { fetchFavoriteIds, removeFavorite, saveFavorite } from "./client";

/**
 * Per-tab view of the server's favorites. The server is the source of truth:
 * ids are refetched on login, tab focus and visibility so that a change made
 * on another device shows up without a reload. Toggles are optimistic and
 * rolled back if the server refuses.
 */
type State = { ids: readonly string[]; loaded: boolean };
let state: State = { ids: [], loaded: false };
let owner: string | null = null;
let epoch = 0;
const listeners = new Set<() => void>();
const pendingToggles = new Map<string, Promise<void>>();

function publish(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

async function refresh(): Promise<void> {
  const mine = epoch;
  try {
    // A toggle made while the session was restoring may still be in flight.
    await Promise.all(pendingToggles.values());
    const ids = await fetchFavoriteIds();
    // Ignore the answer if the user changed meanwhile or a toggle is in flight.
    if (mine === epoch && pendingToggles.size === 0)
      publish({ ids, loaded: true });
  } catch (error) {
    if (mine !== epoch) return;
    if (error instanceof ApiRequestError && error.status === 401)
      publish({ ids: [], loaded: true });
    else publish({ ...state, loaded: true });
  }
}

/** Keep the store bound to the signed-in user (null = signed out). */
function bind(userId: string | null) {
  if (owner === userId) return;
  // Signed-out -> signed-in is the session-restore case: a save clicked while
  // restoring already ran for this user (requireAuth waited for the session),
  // so keep its optimistic id and let refresh() wait for it.
  const restoring = owner === null && userId !== null;
  owner = userId;
  if (!restoring) {
    epoch += 1;
    pendingToggles.clear();
  }
  publish({
    ids: restoring ? state.ids.filter((id) => pendingToggles.has(id)) : [],
    loaded: userId === null,
  });
  if (userId) void refresh();
}

export function useFavorites(userId: string | null) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  useEffect(() => {
    bind(userId);
    if (!userId) return;
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId]);

  /** Resolves to the new saved state; throws ApiRequestError on failure. */
  const setSaved = useCallback(
    async (productId: string, saved: boolean): Promise<boolean> => {
      if (!realProductId(productId))
        throw new ApiRequestError(404, "Sản phẩm này chưa thể lưu.");
      const mine = epoch;
      const before = state.ids;
      const has = before.includes(productId);
      if (has === saved) return saved;
      publish({
        ids: saved
          ? [productId, ...before]
          : before.filter((id) => id !== productId),
        loaded: true,
      });
      const run = (async () => {
        try {
          if (saved) await saveFavorite(productId);
          else await removeFavorite(productId);
        } catch (error) {
          if (mine === epoch)
            publish({
              ids: saved
                ? state.ids.filter((id) => id !== productId)
                : [productId, ...state.ids.filter((id) => id !== productId)],
              loaded: true,
            });
          throw error;
        }
      })();
      pendingToggles.set(productId, run.catch(() => {}));
      try {
        await run;
      } finally {
        if (mine === epoch) pendingToggles.delete(productId);
      }
      return saved;
    },
    [],
  );
  return { ids: snapshot.ids, loaded: snapshot.loaded, setSaved };
}
