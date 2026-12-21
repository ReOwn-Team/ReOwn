import type { components } from "@reown/api-contract";
import { jsonRequest } from "@/lib/api/json-request";
import { asListing } from "@/lib/products/client";
import type { Listing } from "@/mocks/data";

type ApiProduct = components["schemas"]["ProductResponse"];
type FavoritePage = {
  items: { id: string; createdAt: string; product: ApiProduct }[];
  nextCursor: string | null;
};

export async function fetchFavoriteIds(): Promise<string[]> {
  const result = await jsonRequest<{ productIds: string[] }>("/api/favorites/ids");
  return result.productIds;
}
export async function fetchFavorites(
  cursor?: string,
): Promise<{ items: Listing[]; nextCursor: string | null }> {
  const page = await jsonRequest<FavoritePage>(
    `/api/favorites${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
  return {
    items: page.items.map((item) => asListing(item.product)),
    nextCursor: page.nextCursor,
  };
}
export const saveFavorite = (productId: string) =>
  jsonRequest<{ productId: string; saved: true }>(`/api/favorites/${productId}`, {
    method: "PUT",
  });
export const removeFavorite = (productId: string) =>
  jsonRequest<void>(`/api/favorites/${productId}`, { method: "DELETE" });
