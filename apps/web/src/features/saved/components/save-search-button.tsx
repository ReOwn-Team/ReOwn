"use client";
import { useState } from "react";
import { useAuth } from "@/lib/auth/provider";
import type { BrowseFilters } from "@/lib/products/taxonomy";
import {
  createSavedSearch,
  describeFilters,
  filtersFromBrowse,
} from "@/lib/saved-searches/client";

/** "Lưu tìm kiếm" for the current browse filters (signed-in users only). */
export function SaveSearchButton({ filters }: { filters: BrowseFilters }) {
  const { user } = useAuth();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState("");
  const saved = filtersFromBrowse(filters);
  if (!user || !saved) return null;
  async function save() {
    if (!saved || state === "busy") return;
    setState("busy");
    setError("");
    try {
      await createSavedSearch({
        name: describeFilters(saved).slice(0, 100) || "Tìm kiếm",
        filters: saved,
        alertEnabled: true,
      });
      setState("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa lưu được.");
      setState("idle");
    }
  }
  return (
    <div className="save-search">
      <button
        type="button"
        className="browse-filter-button"
        onClick={save}
        disabled={state !== "idle"}
      >
        {state === "done" ? "Đã lưu tìm kiếm" : "Lưu tìm kiếm này"}
      </button>
      <p className="small muted" role="status">
        {state === "done"
          ? "Xem và quản lý ở trang Sản phẩm đã lưu."
          : ""}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
