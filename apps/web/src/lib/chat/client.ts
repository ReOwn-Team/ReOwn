import { ApiRequestError, jsonRequest } from "@/lib/api/json-request";
import { authSession } from "@/lib/auth/session";

export type ChatRole = "buyer" | "seller";
export type ScamSignal = "external_link" | "bank_account";
export type ChatProduct = {
  id: string;
  slug: string;
  title: string;
  imageUrl: string | null;
};
export type ChatConversation = {
  id: string;
  status: "active" | "blocked";
  lastMessageAt: string | null;
  createdAt: string;
  role: ChatRole;
  counterpart: { id: string; displayName: string };
  product: ChatProduct;
};
export type ChatConversationItem = ChatConversation & {
  unreadCount: number;
  lastMessage: { senderId: string; preview: string; createdAt: string } | null;
};
export type ChatConversationDetail = ChatConversation & { blockedByMe: boolean };
export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  images: { url: string }[];
  readAt: string | null;
  createdAt: string;
  scamSignals: ScamSignal[];
};

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const MESSAGES: Record<number, string> = {
  400: "Nội dung chưa hợp lệ. Kiểm tra lại rồi thử lại.",
  403: "Hội thoại đã bị chặn nên không thể nhắn tin.",
  404: "Không tìm thấy hội thoại này.",
  409: "Bạn đã báo cáo mục này và đang chờ xử lý.",
  413: "Ảnh vượt quá 5 MB.",
  422: "Tin nhắn chứa nội dung không được phép.",
  429: "Bạn gửi quá nhanh. Vui lòng thử lại sau ít phút.",
};
export const chatError = (error: unknown) =>
  error instanceof ApiRequestError
    ? (MESSAGES[error.status] ?? error.message)
    : "Chưa thể xử lý yêu cầu. Vui lòng thử lại.";

const base = "/api/chat";

export const openConversation = (body: { productId: string; buyerId?: string }) =>
  jsonRequest<ChatConversation>(`${base}/conversations`, {
    method: "POST",
    body,
  });
export const listConversations = (cursor?: string | null) =>
  jsonRequest<{ items: ChatConversationItem[]; nextCursor: string | null }>(
    `${base}/conversations${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
export const getConversation = (id: string) =>
  jsonRequest<ChatConversationDetail>(`${base}/conversations/${id}`);
export const listMessages = (
  id: string,
  options: { cursor?: string | null; after?: string | null; limit?: number } = {},
) => {
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.after) params.set("after", options.after);
  if (options.limit) params.set("limit", String(options.limit));
  const query = params.toString();
  return jsonRequest<{ items: ChatMessage[]; nextCursor: string | null }>(
    `${base}/conversations/${id}/messages${query ? `?${query}` : ""}`,
  );
};
export const sendMessage = (id: string, body: string) =>
  jsonRequest<ChatMessage>(`${base}/conversations/${id}/messages`, {
    method: "POST",
    body: { body },
  });
export async function sendImage(
  id: string,
  file: File,
  caption: string,
): Promise<ChatMessage> {
  const form = new FormData();
  form.set("file", file);
  if (caption) form.set("body", caption);
  let response: Response;
  try {
    response = await fetch(`${base}/conversations/${id}/messages/image`, {
      method: "POST",
      headers: { "X-ReOwn-Client": "web" },
      body: form,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new ApiRequestError(0, "Không kết nối được máy chủ. Hãy thử lại.");
  }
  if (response.status === 401) await authSession.reload();
  if (!response.ok) throw new ApiRequestError(response.status, "");
  return (await response.json()) as ChatMessage;
}
export const markRead = (id: string) =>
  jsonRequest<{ updated: number }>(`${base}/conversations/${id}/read`, {
    method: "POST",
  });
export const blockConversation = (id: string) =>
  jsonRequest<{ blocked: boolean; status: string }>(
    `${base}/conversations/${id}/block`,
    { method: "POST" },
  );
export const unblockConversation = (id: string) =>
  jsonRequest<{ blocked: boolean; status: string }>(
    `${base}/conversations/${id}/block`,
    { method: "DELETE" },
  );
export const reportConversation = (
  id: string,
  body: { reasonCode: string; messageId?: string; description: string },
) =>
  jsonRequest<{ id: string }>(`${base}/conversations/${id}/report`, {
    method: "POST",
    body,
  });
export const unreadCount = () =>
  jsonRequest<{ unreadCount: number }>(`${base}/unread-count`);
export const realtimeTicket = () =>
  jsonRequest<{ url: string | null; ticket: string | null; expiresIn: number }>(
    `${base}/realtime-ticket`,
    { method: "POST", body: {} },
  );
