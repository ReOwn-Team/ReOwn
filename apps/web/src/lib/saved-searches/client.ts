import { jsonRequest } from "@/lib/api/json-request";
import { CATEGORY_GROUPS, type BrowseFilters } from "@/lib/products/taxonomy";

export type SavedSearchFilters = {
  q?: string;
  category?: string[];
  condition?: string[];
  minPrice?: number;
  maxPrice?: number;
  location?: string;
};
export type SavedSearch = {
  id: string;
  name: string;
  filters: SavedSearchFilters;
  alertEnabled: boolean;
  lastAlertAt: string | null;
  createdAt: string;
};

export const listSavedSearches = () =>
  jsonRequest<{ items: SavedSearch[] }>("/api/saved-searches").then(
    (r) => r.items,
  );
export const createSavedSearch = (body: {
  name: string;
  filters: SavedSearchFilters;
  alertEnabled: boolean;
}) =>
  jsonRequest<SavedSearch>("/api/saved-searches", { method: "POST", body });
export const updateSavedSearch = (
  id: string,
  body: Partial<{ name: string; alertEnabled: boolean }>,
) =>
  jsonRequest<SavedSearch>(`/api/saved-searches/${id}`, {
    method: "PATCH",
    body,
  });
export const deleteSavedSearch = (id: string) =>
  jsonRequest<void>(`/api/saved-searches/${id}`, { method: "DELETE" });

/** Browse URL params -> saved filters (price budget ids are resolved by the caller). */
export function describeFilters(f: SavedSearchFilters): string {
  const parts = [
    f.q && `“${f.q}”`,
    f.category?.join(", "),
    f.condition?.join(", "),
    f.minPrice !== undefined || f.maxPrice !== undefined
      ? `${f.minPrice?.toLocaleString("vi-VN") ?? "0"} – ${f.maxPrice?.toLocaleString("vi-VN") ?? "không giới hạn"} ₫`
      : "",
    f.location,
  ].filter(Boolean);
  return parts.join(" · ");
}
/** Link back into browse for a saved search (reverses category groups). */
export function browseHref(f: SavedSearchFilters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.category?.length) {
    const key = [...f.category].sort().join("|");
    const group = CATEGORY_GROUPS.find(
      (g) => g.value !== "Tất cả" && [...g.values].sort().join("|") === key,
    );
    p.set("category", group?.value ?? f.category[0]);
  }
  if (f.condition?.[0]) p.set("condition", f.condition[0]);
  if (f.location) p.set("location", f.location);
  if (f.maxPrice !== undefined) p.set("budget", String(f.maxPrice));
  const text = p.toString();
  return `/browse${text ? `?${text}` : ""}`;
}

/** Current browse filters -> saved filters; null when nothing is filtered. */
export function filtersFromBrowse(f: BrowseFilters): SavedSearchFilters | null {
  const group = CATEGORY_GROUPS.find((g) => g.value === f.category);
  const category =
    f.category === "Tất cả"
      ? undefined
      : group
        ? [...group.values]
        : [f.category];
  const out: SavedSearchFilters = {
    ...(f.q ? { q: f.q } : {}),
    ...(category ? { category } : {}),
    ...(f.condition ? { condition: [f.condition] } : {}),
    ...(f.budget ? { maxPrice: Number(f.budget) } : {}),
    ...(f.location ? { location: f.location } : {}),
  };
  return Object.keys(out).length ? out : null;
}
