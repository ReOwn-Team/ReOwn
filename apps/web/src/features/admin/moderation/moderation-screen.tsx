"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ModerationLock } from "../products/moderation-lock";
import {
    REASON_LABELS,
    addKeyword,
    assignReport,
    getReport,
    listKeywords,
    listReports,
    removeKeyword,
    resolveOrderDispute,
    resolveReport,
    type AdminChatEvidence,
    type AdminReport,
    type AdminReportDetail,
    type BannedKeyword,
    type ReportStatus,
} from "@/lib/moderation/client";

const msg = (e: unknown) =>
    e instanceof Error ? e.message : "Không xử lý được yêu cầu.";
const statusLabel: Record<ReportStatus, string> = {
    open: "Chờ xử lý",
    in_review: "Đang xem xét",
    resolved: "Đã xử lý",
    dismissed: "Bác bỏ",
};
const reason = (code: string) => REASON_LABELS[code] ?? code;
const signalLabel: Record<string, string> = {
    external_link: "Có liên kết ngoài",
    bank_account: "Có số tài khoản",
};

export function AdminModerationScreen() {
    const [status, setStatus] = useState<ReportStatus | "">("open");
    const [items, setItems] = useState<AdminReport[]>([]);
    const [next, setNext] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [detail, setDetail] = useState<AdminReportDetail | null>(null);
    const [note, setNote] = useState("");
    const [hide, setHide] = useState(false);
    const [busy, setBusy] = useState(false);

    const [tick, setTick] = useState(0);
    const [more, setMore] = useState<string | null>(null);
    useEffect(() => {
        let active = true;
        listReports({ status: status || undefined, cursor: more })
            .then((page) => {
                if (!active) return;
                setItems((old) => (more ? [...old, ...page.items] : page.items));
                setNext(page.nextCursor);
                setError("");
            })
            .catch((e) => active && setError(msg(e)))
            .finally(() => active && setLoading(false));
        return () => {
            active = false;
        };
    }, [status, more, tick]);
    const reload = () => {
        setLoading(true);
        setMore(null);
        setTick((n) => n + 1);
    };

    async function open(id: string) {
        setError("");
        setNote("");
        setHide(false);
        try {
            setDetail(await getReport(id));
        } catch (e) {
            setError(msg(e));
        }
    }
    async function act(fn: () => Promise<unknown>) {
        if (!detail) return;
        setBusy(true);
        setError("");
        try {
            await fn();
            setDetail(null);
            reload();
        } catch (e) {
            setError(msg(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="stack">
            <h1>Kiểm duyệt báo cáo</h1>
            <label>
                Trạng thái{" "}
                <select value={status} onChange={(e) => { setLoading(true); setMore(null); setStatus(e.target.value as ReportStatus | "") }}>
                    <option value="">Tất cả</option>
                    {(Object.keys(statusLabel) as ReportStatus[]).map((s) => (
                        <option key={s} value={s}>{statusLabel[s]}</option>
                    ))}
                </select>
            </label>
            {error && <p role="alert">{error}</p>}
            {loading && <p role="status">Đang tải…</p>}
            {!loading && !items.length && !error && <p>Không có báo cáo nào.</p>}
            <ul className="stack">
                {items.map((r) => (
                    <li key={r.id} className="panel">
                        <strong>{reason(r.reasonCode)}</strong> ·{" "}
                        {r.orderId ? "Đơn hàng" : r.productId ? "Tin đăng" : r.conversationId ? "Tin nhắn" : "Người dùng"} · {statusLabel[r.status]} ·{" "}
                        <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString("vi-VN")}</time>{" "}
                        <button type="button" className="button" onClick={() => open(r.id)}>Xem</button>
                    </li>
                ))}
            </ul>
            {next && (
                <button type="button" className="button" disabled={loading} onClick={() => { setLoading(true); setMore(next); }}>
                    Tải thêm
                </button>
            )}
            {detail && (
                <section className="panel stack" aria-label="Chi tiết báo cáo">
                    <h2>Báo cáo: {reason(detail.reasonCode)}</h2>
                    <p>Người báo cáo: {detail.reporter.displayName}</p>
                    {detail.description && <p>{detail.description}</p>}
                    {detail.product && (
                        <p>Tin: <strong>{detail.product.title}</strong> ({detail.product.status})</p>
                    )}
                    {detail.product?.moderationLockedAt && (
                        <ModerationLock
                            key={detail.product.id}
                            productId={detail.product.id}
                            lockedAt={detail.product.moderationLockedAt}
                        />
                    )}
                    {detail.reportedUser && (
                        <p>Người bị báo cáo: <strong>{detail.reportedUser.displayName}</strong> ({detail.reportedUser.status})</p>
                    )}
                    {detail.conversationId && !detail.chat && (
                        <p className="small muted">Hội thoại được báo cáo đã bị xóa.</p>
                    )}
                    {detail.chat && <ChatEvidence chat={detail.chat} />}
                    {detail.scamSignals.length > 0 && (
                        <p role="note">
                            Dấu hiệu nghi ngờ (tự động, chỉ tham khảo):{" "}
                            {detail.scamSignals.map((s) => signalLabel[s] ?? s).join(", ")}
                        </p>
                    )}
                    {detail.resolutionNote && <p>Ghi chú xử lý: {detail.resolutionNote}</p>}
                    {detail.status === "open" && (
                        <button type="button" className="button" disabled={busy} onClick={() => act(() => assignReport(detail.id))}>
                            Nhận xử lý
                        </button>
                    )}
                    {(detail.status === "open" || detail.status === "in_review") && (
                        <>
                            <label>
                                Ghi chú (bắt buộc)
                                <textarea value={note} rows={3} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
                            </label>
                            {detail.reasonCode === "order_dispute" && detail.orderId ? (
                                <div>
                                    <p className="small muted">
                                        Giao dịch tiền mặt, ReOwn không giữ tiền: chỉ ghi nhận kết quả đơn.
                                    </p>
                                    <button type="button" className="button primary" disabled={busy || !note.trim()}
                                        onClick={() => act(() => resolveOrderDispute(detail.id, { outcome: "completed", note }))}>
                                        Đánh dấu đơn hoàn tất
                                    </button>{" "}
                                    <button type="button" className="button" disabled={busy || !note.trim()}
                                        onClick={() => act(() => resolveOrderDispute(detail.id, { outcome: "cancelled", note }))}>
                                        Hủy đơn
                                    </button>
                                </div>
                            ) : (
                            <>
                            {detail.productId && (
                                <label>
                                    <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} /> Ẩn tin đăng
                                </label>
                            )}
                            <div>
                                <button type="button" className="button primary" disabled={busy || !note.trim()}
                                    onClick={() => act(() => resolveReport(detail.id, { decision: "resolved", note, hideProduct: hide }))}>
                                    Xác nhận vi phạm
                                </button>{" "}
                                <button type="button" className="button" disabled={busy || !note.trim()}
                                    onClick={() => act(() => resolveReport(detail.id, { decision: "dismissed", note, hideProduct: false }))}>
                                    Bác bỏ
                                </button>
                            </div>
                            </>
                            )}
                        </>
                    )}
                    <button type="button" className="button ghost" onClick={() => setDetail(null)}>Đóng</button>
                </section>
            )}
            <KeywordsPanel />
        </div>
    );
}

function ChatEvidence({ chat }: { chat: AdminChatEvidence }) {
    const names: Record<string, string> = {
        [chat.buyer.id]: `${chat.buyer.displayName} (người mua)`,
        [chat.seller.id]: `${chat.seller.displayName} (người bán)`,
    };
    return (
        <section className="moderation-chat" aria-labelledby="moderation-chat-heading">
            <h3 id="moderation-chat-heading">Bằng chứng hội thoại</h3>
            <p className="small muted">
                Tin: <strong>{chat.product.title}</strong> · {chat.status === "blocked" ? "Đã chặn" : "Đang hoạt động"}
            </p>
            {chat.reportedMessageFound === false && (
                <p className="small muted">Tin nhắn bị báo cáo không còn tồn tại.</p>
            )}
            {chat.messages.length === 0 ? (
                <p className="small muted">Hội thoại chưa có tin nhắn.</p>
            ) : (
                <ol className="moderation-chat-log">
                    {chat.messages.map((m) => (
                        <li key={m.id} className={m.reported ? "is-reported" : undefined} aria-current={m.reported ? "true" : undefined}>
                            <div className="moderation-chat-meta">
                                <strong>{names[m.senderId] ?? "Người dùng"}</strong>{" "}
                                <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString("vi-VN")}</time>
                                {m.reported && <span className="moderation-chat-flag">Tin bị báo cáo</span>}
                            </div>
                            {m.body && <p>{m.body}</p>}
                            {m.imageCount > 0 && <p className="small muted">[{m.imageCount} hình ảnh]</p>}
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}

function KeywordsPanel() {
    const [items, setItems] = useState<BannedKeyword[]>([]);
    const [value, setValue] = useState("");
    const [error, setError] = useState("");
    const [tick, setTick] = useState(0);
    useEffect(() => {
        let active = true;
        listKeywords()
            .then((r) => active && setItems(r.items))
            .catch((e) => active && setError(msg(e)));
        return () => {
            active = false;
        };
    }, [tick]);
    const load = async () => setTick((n) => n + 1);
    async function add(event: FormEvent) {
        event.preventDefault();
        setError("");
        try {
            await addKeyword(value);
            setValue("");
            await load();
        } catch (e) {
            setError(msg(e));
        }
    }
    return (
        <section className="panel stack" aria-label="Từ khóa bị cấm">
            <h2>Từ khóa bị cấm</h2>
            <form onSubmit={add}>
                <input value={value} onChange={(e) => setValue(e.target.value)} aria-label="Từ khóa" maxLength={100} />{" "}
                <button className="button" type="submit" disabled={value.trim().length < 2}>Thêm</button>
            </form>
            {error && <p role="alert">{error}</p>}
            <ul>
                {items.map((k) => (
                    <li key={k.id}>
                        {k.keyword}{" "}
                        <button type="button" className="button ghost" onClick={async () => { await removeKeyword(k.id).catch((e) => setError(msg(e))); await load(); }}>
                            Xóa
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
