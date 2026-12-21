import { authSession } from "@/lib/auth/session";
import type { components } from "@reown/api-contract";

export type ApiOrder = components["schemas"]["OrderResponse"];
export type ApiReview = components["schemas"]["ReviewResponse"];
export type UserReviews = components["schemas"]["UserReviewsResponse"];
export type OrderStatus = ApiOrder["status"];
export type OrderAction = ApiOrder["actions"][number];

export const statusLabel: Record<OrderStatus, string> = {
  pending: "Chờ người bán xác nhận",
  confirmed: "Đã xác nhận",
  handed_over: "Đã giao / gặp",
  completed: "Hoàn tất",
  cancelled: "Đã hủy",
  disputed: "Đang tranh chấp",
};

export class OrderRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function message(status: number, code?: string) {
  if (code === "PRODUCT_RESERVED")
    return "Sản phẩm đang có người đặt hoặc đã bán.";
  if (code === "PAYMENT_METHOD_IN_DEVELOPMENT" || code === "FULFILLMENT_IN_DEVELOPMENT")
    return "Tính năng này đang phát triển.";
  if (code === "ORDER_NOT_COMPLETED")
    return "Chỉ đánh giá được sau khi giao dịch hoàn tất.";
  if (code === "REVIEW_EXISTS") return "Bạn đã đánh giá giao dịch này.";
  if (code === "USER_BLOCKED")
    return "Bạn không thể đặt mua vì một trong hai bên đã chặn người kia.";
  if (code === "RECEIVE_NOT_YET_ALLOWED")
    return "Người bán cần bấm đã giao/gặp trước. Bạn có thể tự xác nhận sau thời gian chờ.";
  if (status === 401) return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (status === 403) return "Bạn không thể thực hiện thao tác này.";
  if (status === 404) return "Không tìm thấy đơn hàng hoặc sản phẩm.";
  if (status === 409)
    return "Trạng thái đã thay đổi. Hãy tải lại rồi thử lại.";
  if (status === 400) return "Thông tin chưa hợp lệ. Kiểm tra lại.";
  return "Chưa thể xử lý yêu cầu. Vui lòng thử lại.";
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      "X-ReOwn-Client": "web",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    cache: "no-store",
    credentials: "same-origin",
  });
  const body = await response.json().catch(() => null);
  if (response.status === 401) await authSession.reload();
  if (!response.ok) {
    const code = typeof body?.error === "string" ? body.error : undefined;
    throw new OrderRequestError(response.status, message(response.status, code), code);
  }
  return body as T;
}

export type PlaceOrderInput = {
  idempotencyKey: string;
  productId: string;
  recipientName: string;
  recipientPhone: string;
  meetupLocation?: string;
  note?: string;
};

export const placeOrder = (input: PlaceOrderInput) =>
  request<ApiOrder>("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      ...input,
      paymentMethod: "cash",
      fulfillmentMethod: "meetup",
      note: input.note || undefined,
      meetupLocation: input.meetupLocation || undefined,
    }),
  });

export const listOrders = (role: "buyer" | "seller") =>
  request<ApiOrder[]>(`/api/orders?role=${role}`);
export const getOrder = (id: string) => request<ApiOrder>(`/api/orders/${id}`);
export const orderAction = (
  id: string,
  action: OrderAction,
  body?: { reason: string },
) =>
  request<ApiOrder>(`/api/orders/${id}/${action}`, {
    method: "POST",
    body: body ? JSON.stringify(body) : undefined,
  });

export const reviewOrder = (
  id: string,
  input: { rating: number; comment: string },
) =>
  request<ApiReview>(`/api/orders/${id}/reviews`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const getOrderReviews = (id: string) =>
  request<ApiReview[]>(`/api/orders/${id}/reviews`);
export const getUserReviews = (userId: string) =>
  request<UserReviews>(`/api/reviews/users/${userId}`);
