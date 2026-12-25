import { authSession } from "@/lib/auth/session";

export const REPORT_REASONS = [
    { value: "scam", label: "Lừa đảo" },
    { value: "counterfeit", label: "Hàng giả, hàng nhái" },
    { value: "prohibited_item", label: "Hàng cấm" },
    { value: "inappropriate", label: "Nội dung không phù hợp" },
    { value: "harassment", label: "Quấy rối" },
    { value: "other", label: "Lý do khác" },
] as const;
/** Labels for every reasonCode the queue can contain, including system-filed ones. */
export const REASON_LABELS: Record<string, string> = {
    ...Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label])),
    order_dispute: "Tranh chấp đơn hàng",
};
export type ReportReason = (typeof REPORT_REASONS)[number]["value"];
export type ReportStatus = "open" | "in_review" | "resolved" | "dismissed";

export type AdminReport = {
    id: string;
    reporterId: string;
    productId: string | null;
    orderId: string | null;
    reportedUserId: string | null;
    conversationId: string | null;
    messageId: string | null;
    reasonCode: string;
    description: string;
    status: ReportStatus;
    assignedToId: string | null;
    resolutionNote: string | null;
    resolvedAt: string | null;
    createdAt: string;
};
export type AdminChatEvidence = {
    id: string;
    status: string;
    product: { id: string; title: string };
    buyer: { id: string; displayName: string };
    seller: { id: string; displayName: string };
    /** null when the whole thread was reported; false when the message is gone. */
    reportedMessageFound: boolean | null;
    messages: {
        id: string;
        senderId: string;
        body: string;
        imageCount: number;
        createdAt: string;
        reported: boolean;
    }[];
};
export type AdminReportDetail = AdminReport & {
    product: {
        id: string;
        title: string;
        description: string;
        status: string;
        moderationLockedAt?: string | null;
    } | null;
    reportedUser: { id: string; displayName: string; status: string } | null;
    reporter: { id: string; displayName: string };
    /** Chat thread the report was filed from, if it still exists. */
    chat?: AdminChatEvidence | null;
    scamSignals: string[];
};
export type BannedKeyword = { id: string; keyword: string; createdAt: string };

const messages: Record<number, string> = {
    400: "Dữ liệu không hợp lệ.",
    401: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
    403: "Bạn không có quyền thực hiện thao tác này.",
    404: "Không tìm thấy mục này.",
    409: "Thao tác này đã được thực hiện hoặc không còn phù hợp.",
    429: "Bạn thao tác quá nhiều. Vui lòng thử lại sau.",
};

async function call<T>(
    base: string,
    path: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${base}${path}`, {
            method: init.method ?? "GET",
            signal: init.signal,
            credentials: "same-origin",
            cache: "no-store",
            headers: {
                "X-ReOwn-Client": "web",
                ...(init.body !== undefined
                    ? { "Content-Type": "application/json" }
                    : {}),
            },
            ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        });
    } catch (error) {
        if (init.signal?.aborted) throw error;
        throw new Error("Không thể kết nối. Kiểm tra mạng và thử lại.");
    }
    if (response.status === 401) void authSession.reload();
    if (!response.ok)
        throw new Error(messages[response.status] ?? "Không xử lý được yêu cầu.");
    return (await response.json().catch(() => ({}))) as T;
}

const user = (path: string, init?: Parameters<typeof call>[2]) =>
    call("/api/moderation", path, init);
const admin = <T>(path: string, init?: Parameters<typeof call>[2]) =>
    call<T>("/api/admin/moderation", path, init);

export const reportTarget = (body: {
    targetType: "product" | "user";
    targetId: string;
    reasonCode: ReportReason;
    description: string;
}) => user("/reports", { method: "POST", body });
export const blockUser = (id: string) => user(`/blocks/${id}`, { method: "POST" });
export const unblockUser = (id: string) => user(`/blocks/${id}`, { method: "DELETE" });
export const listBlocked = () =>
    call<{ items: { id: string; displayName: string }[] }>("/api/moderation", "/blocks");

export const listReports = (
    filters: { status?: ReportStatus; cursor?: string | null },
    signal?: AbortSignal,
) => {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (filters.cursor) params.set("cursor", filters.cursor);
    const q = params.toString();
    return admin<{ items: AdminReport[]; nextCursor: string | null }>(
        `/reports${q ? `?${q}` : ""}`,
        { signal },
    );
};
export const getReport = (id: string) => admin<AdminReportDetail>(`/reports/${id}`);
export const assignReport = (id: string) =>
    admin(`/reports/${id}/assign`, { method: "POST" });
export const resolveReport = (
    id: string,
    body: { decision: "resolved" | "dismissed"; note: string; hideProduct: boolean },
) => admin(`/reports/${id}/resolve`, { method: "POST", body });
/** Close an order_dispute report: the cash order is marked completed or cancelled. */
export const resolveOrderDispute = (
    id: string,
    body: { outcome: "completed" | "cancelled"; note: string },
) => admin(`/reports/${id}/resolve-dispute`, { method: "POST", body });
/** Lifts the moderation lock. The listing status is left for the seller to change. */
export const unlockProduct = (id: string) =>
    admin(`/products/${id}/unlock`, { method: "POST" });
export const listKeywords = () =>
    admin<{ items: BannedKeyword[] }>("/banned-keywords");
export const addKeyword = (keyword: string) =>
    admin("/banned-keywords", { method: "POST", body: { keyword } });
export const removeKeyword = (id: string) =>
    admin(`/banned-keywords/${id}`, { method: "DELETE" });
