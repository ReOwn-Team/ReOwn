import { ApiRequestError, jsonRequest } from "@/lib/api/json-request";

export type NotificationType =
  | "message"
  | "order_update"
  | "review_received"
  | "moderation"
  | "price_drop";

export type NotificationItem = {
  id: string;
  type: NotificationType | (string & {});
  payload: { title?: string; body?: string; href?: string };
  readAt: string | null;
  createdAt: string;
};

const MESSAGES: Record<number, string> = {
  429: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
};
export const notificationError = (error: unknown) =>
  error instanceof ApiRequestError
    ? (MESSAGES[error.status] ?? error.message)
    : "Chưa thể xử lý yêu cầu. Vui lòng thử lại.";

/** Only same-site paths are ever followed from a notification. */
export const safeHref = (href: unknown) =>
  typeof href === "string" && /^\/(?!\/)/.test(href) ? href : null;

const base = "/api/notifications";

export const listNotifications = (cursor?: string | null) =>
  jsonRequest<{ items: NotificationItem[]; nextCursor: string | null }>(
    `${base}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
export const markNotificationRead = (id: string) =>
  jsonRequest<{ id: string; read: true }>(`${base}/${id}/read`, {
    method: "POST",
    body: {},
  });
export const markAllNotificationsRead = () =>
  jsonRequest<{ updated: number }>(`${base}/read-all`, {
    method: "POST",
    body: {},
  });
