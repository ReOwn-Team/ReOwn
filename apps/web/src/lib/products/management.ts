import { authSession } from "@/lib/auth/session";
import { LISTING_LOCKED_MESSAGE } from "./client";

export type ListingStats = {
  id: string;
  viewCount: number;
  favoriteCount: number;
  expiresAt: string | null;
  nextBumpAt: string | null;
  canBump: boolean;
  canRenew: boolean;
};
export class ManagementError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAt?: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/products/mine/${path}`, {
    method,
    headers: {
      "X-ReOwn-Client": "web",
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
    cache: "no-store",
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) await authSession.reload();
  if (!response.ok) {
    const next = data?.nextBumpAt ?? data?.renewableFrom;
    throw new ManagementError(
      response.status,
      data?.error === "LISTING_LOCKED"
        ? LISTING_LOCKED_MESSAGE
        : response.status === 401
        ? "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
        : response.status === 404
          ? "Không tìm thấy tin đăng của bạn."
          : response.status === 429
            ? "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."
            : response.status === 409 && data?.nextBumpAt
              ? "Bạn vừa đẩy tin gần đây. Hãy thử lại sau khi hết thời gian chờ."
              : response.status === 409 && data?.renewableFrom
                ? "Tin chưa đến thời hạn gia hạn."
                : response.status === 409
                  ? "Chỉ tin đang hiển thị mới dùng được thao tác này."
                  : response.status === 400
                    ? "Giá mới chưa hợp lệ hoặc không thay đổi."
                    : "Chưa xử lý được. Vui lòng thử lại.",
      typeof next === "string" ? next : undefined,
    );
  }
  return data as T;
}

export const getListingStats = (id: string) => call<ListingStats>(`${id}/stats`);
export const bumpListing = (id: string) =>
  call<{ bumpedAt: string; nextBumpAt: string }>(`${id}/bump`, "POST");
export const renewListing = (id: string) =>
  call<{ expiresAt: string }>(`${id}/renew`, "POST");
export const changeListingPrice = (id: string, price: number) =>
  call<{ price: number; previousPrice: number }>(`${id}/price`, "POST", { price });
