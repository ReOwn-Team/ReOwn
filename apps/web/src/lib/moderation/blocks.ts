"use client";
import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth/provider";
import { listBlocked } from "./client";

/**
 * Ids of users the signed-in viewer has blocked, shared by every product grid.
 * The public catalogue is cached and anonymous, so listings of blocked sellers
 * are hidden here on the client; ordering between blocked users is refused by
 * the API (USER_BLOCKED) either way.
 */
const EMPTY: ReadonlySet<string> = new Set();
let ids: ReadonlySet<string> = EMPTY;
let loadedFor: string | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
    for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function load(userId: string) {
    if (loadedFor === userId || inflight) return;
    inflight = listBlocked()
        .then((result) => {
            ids = new Set(result.items.map((item) => item.id));
            loadedFor = userId;
            emit();
        })
        .catch(() => {
            // Not fatal: listings stay visible, orders are still checked server-side.
        })
        .finally(() => {
            inflight = null;
        });
}

/** Update the local set right after a block/unblock so grids react at once. */
export function markBlocked(userId: string, blocked: boolean) {
    const next = new Set(ids);
    if (blocked) next.add(userId);
    else next.delete(userId);
    ids = next;
    emit();
}

export function useBlockedIds(): ReadonlySet<string> {
    const viewerId = useAuth().user?.id ?? null;
    useEffect(() => {
        if (!viewerId) {
            if (loadedFor !== null) {
                ids = EMPTY;
                loadedFor = null;
                emit();
            }
            return;
        }
        load(viewerId);
    }, [viewerId]);
    const current = useSyncExternalStore(subscribe, () => ids, () => EMPTY);
    return viewerId ? current : EMPTY;
}
