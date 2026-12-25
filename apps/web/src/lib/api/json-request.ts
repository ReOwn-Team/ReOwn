import { authSession } from "@/lib/auth/session";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<number, string> = {
  400: "Thông tin chưa hợp lệ. Kiểm tra lại rồi thử lại.",
  401: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  404: "Không tìm thấy mục này. Có thể nó đã bị xóa hoặc không còn hiển thị.",
  409: "Dữ liệu vừa thay đổi ở nơi khác. Hãy thử lại.",
  422: "Bạn đã đạt giới hạn cho phép.",
  429: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
};

/** Same-origin JSON call to a BFF route; never talks to the API directly. */
export async function jsonRequest<T>(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        "X-ReOwn-Client": "web",
        ...(options.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new ApiRequestError(0, "Không kết nối được máy chủ. Hãy thử lại.");
  }
  if (response.status === 401) await authSession.reload();
  if (!response.ok)
    throw new ApiRequestError(
      response.status,
      MESSAGES[response.status] ?? "Chưa thể xử lý yêu cầu. Vui lòng thử lại.",
    );
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
