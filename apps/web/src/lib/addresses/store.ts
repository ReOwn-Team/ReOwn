"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  createAddress,
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  updateAddress,
  type AddressInput,
  type SavedAddress,
} from "./client";

/** Address book backed by the API; shared across screens in this tab. */
type State = { items: readonly SavedAddress[]; status: "idle" | "loading" | "ready" | "error" };
let state: State = { items: [], status: "idle" };
let owner: string | null = null;
let epoch = 0;
const listeners = new Set<() => void>();
function publish(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

async function load() {
  const mine = epoch;
  publish({ ...state, status: "loading" });
  try {
    const items = await listAddresses();
    if (mine === epoch) publish({ items, status: "ready" });
  } catch {
    if (mine === epoch) publish({ ...state, status: "error" });
  }
}

export function useAddresses(userId: string | null) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  useEffect(() => {
    if (owner === userId) return;
    owner = userId;
    epoch += 1;
    if (userId) void load();
    else publish({ items: [], status: "idle" });
  }, [userId]);

  // The server owns the default flag, so every write is followed by a reload.
  const run = useCallback(async <T,>(action: () => Promise<T>) => {
    try {
      return await action();
    } finally {
      await load();
    }
  }, []);
  return {
    addresses: snapshot.items,
    status: snapshot.status,
    reload: load,
    create: (input: AddressInput) => run(() => createAddress(input)),
    update: (id: string, input: Partial<AddressInput>) =>
      run(() => updateAddress(id, input)),
    setDefault: (id: string) => run(() => setDefaultAddress(id)),
    remove: (id: string) => run(() => deleteAddress(id)),
  };
}
