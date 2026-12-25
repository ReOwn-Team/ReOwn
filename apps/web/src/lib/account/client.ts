import { AuthError, authError } from "@/lib/auth/errors";
import { authSession } from "@/lib/auth/session";

async function request(path: string, init: RequestInit) {
    try {
        return await fetch(path, {
            credentials: "same-origin",
            cache: "no-store",
            // The export route allows the API 30 s.
            signal: AbortSignal.timeout(35000),
            ...init,
        });
    } catch {
        throw new AuthError(
            "Không nhận được phản hồi từ máy chủ. Vui lòng thử lại.",
        );
    }
}

async function failure(response: Response): Promise<AuthError> {
    const body = (await response.json().catch(() => null)) as {
        error?: unknown;
    } | null;
    // The session itself is gone, so let the rest of the app know.
    if (response.status === 401) void authSession.reload();
    if (body?.error === "OPEN_ORDERS")
        return new AuthError(
            "Bạn còn đơn hàng đang xử lý. Hãy hoàn tất hoặc huỷ các đơn đó rồi thử lại.",
            response.status,
        );
    return authError(
        response.status,
        body,
        undefined,
        response.headers.get("Retry-After"),
    );
}

/** Personal data as a file; `truncated` means a list hit the export limit. */
export async function exportAccountData() {
    const response = await request("/api/account/export", { method: "GET" });
    if (!response.ok) throw await failure(response);
    const broken = new AuthError(
        "Tệp dữ liệu tải về chưa đầy đủ. Vui lòng thử lại.",
    );
    const text = await response.text().catch(() => {
        throw broken;
    });
    let data: { truncated?: unknown };
    try {
        data = JSON.parse(text) as { truncated?: unknown };
    } catch {
        throw broken;
    }
    return {
        file: new Blob([text], { type: "application/json" }),
        truncated: data.truncated === true,
    };
}

export async function deleteAccount(password: string) {
    const response = await request("/api/v1/users/me", {
        method: "DELETE",
        // Longer than the BFF's upstream limit (35 s).
        signal: AbortSignal.timeout(45000),
        headers: {
            "Content-Type": "application/json",
            "X-ReOwn-Client": "web",
        },
        body: JSON.stringify({ password }),
    });
    if (response.status !== 204) throw await failure(response);
}
