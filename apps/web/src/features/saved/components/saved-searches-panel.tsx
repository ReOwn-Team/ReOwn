"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  browseHref,
  deleteSavedSearch,
  describeFilters,
  listSavedSearches,
  updateSavedSearch,
  type SavedSearch,
} from "@/lib/saved-searches/client";

export function SavedSearchesPanel() {
  const [items, setItems] = useState<SavedSearch[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    listSavedSearches()
      .then((value) => active && setItems(value))
      .catch(() => active && setItems([]));
    return () => {
      active = false;
    };
  }, []);
  if (!items || items.length === 0) return null;

  async function toggle(item: SavedSearch) {
    setError("");
    try {
      const next = await updateSavedSearch(item.id, {
        alertEnabled: !item.alertEnabled,
      });
      setItems((current) =>
        current?.map((x) => (x.id === item.id ? next : x)) ?? null,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa cập nhật được.");
    }
  }
  async function remove(item: SavedSearch) {
    setError("");
    try {
      await deleteSavedSearch(item.id);
      setItems((current) => current?.filter((x) => x.id !== item.id) ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa xóa được.");
    }
  }
  return (
    <section className="saved-searches panel stack" aria-labelledby="saved-searches-title">
      <h2 id="saved-searches-title">Tìm kiếm đã lưu</h2>
      <ul className="saved-searches-list">
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <Link href={browseHref(item.filters)}>{item.name}</Link>
              <p className="small muted">{describeFilters(item.filters)}</p>
            </div>
            <div className="action-row">
              <button
                type="button"
                className="button secondary"
                aria-pressed={item.alertEnabled}
                onClick={() => toggle(item)}
              >
                {item.alertEnabled ? "Đang báo tin mới" : "Bật báo tin mới"}
              </button>
              <button
                type="button"
                className="button secondary"
                aria-label={`Xóa tìm kiếm ${item.name}`}
                onClick={() => remove(item)}
              >
                Xóa
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
