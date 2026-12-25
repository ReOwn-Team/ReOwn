"use client";
import { useState } from "react";
import Link from "next/link";

import { money } from "@/mocks/data";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useOrders } from "@/lib/orders/hooks";
import { orderAction, statusLabel, type ApiOrder } from "@/lib/orders/client";
import { deliveryName } from "@/features/purchase/order-format";
import {
    ProductLine,
    StatusBadge,
} from "@/features/purchase/components/order-summary";
import { ReviewDialog } from "@/features/purchase/components/review-dialog";

export function SalesScreen() {
    return (
        <AuthGate loadingVariant="list" title="Đăng nhập để xem đơn bán">
            <SalesContent />
        </AuthGate>
    );
}
function SalesContent() {
    const { data, loading, error, reload, set } = useOrders("seller");
    const [busy, setBusy] = useState("");
    const [failure, setFailure] = useState("");
    const [reviewing, setReviewing] = useState<ApiOrder | null>(null);
    if (loading && !data) return <LoadingScreen />;
    const sales = data ?? [];
    async function act(order: ApiOrder, action: "confirm" | "handover" | "cancel") {
        if (busy) return;
        setBusy(order.id);
        setFailure("");
        try {
            const updated = await orderAction(order.id, action);
            set(sales.map((s) => (s.id === updated.id ? updated : s)));
        } catch (cause) {
            setFailure(cause instanceof Error ? cause.message : "Chưa xử lý được.");
            reload();
        } finally {
            setBusy("");
        }
    }
    const count = (status: ApiOrder["status"]) =>
        sales.filter((s) => s.status === status).length;
    return (
        <div className="container page sales-page">
            <p className="muted">
                Phản hồi đơn mới và theo dõi những món đồ bạn đang bán.
            </p>
            <div className="action-row">
                <Link className="button secondary" href="/listings">
                    Quản lý tin đăng
                </Link>
                <span className="button current-section">Đơn bán</span>
            </div>
            {(error || failure) && (
                <p className="error" role="alert">
                    {failure || error}
                </p>
            )}
            <div className="sales-stats">
                {(["pending", "confirmed", "handed_over"] as const).map((value) => (
                    <div className="panel" key={value}>
                        <b>{count(value)}</b>
                        <span>{statusLabel[value]}</span>
                    </div>
                ))}
            </div>
            {sales.length ? (
                <div className="stack">
                    {sales.map((sale) => (
                        <article className="purchase-card order-list-card" key={sale.id}>
                            <div className="purchase-card-heading">
                                <span className="small muted">{sale.orderCode}</span>
                                <StatusBadge status={sale.status} />
                            </div>
                            <div className="order-list-main">
                                <ProductLine product={sale.product} />
                                <div className="order-list-total">
                                    <span className="small muted">Giá bán</span>
                                    <b>{money(sale.totalPrice)}</b>
                                </div>
                            </div>
                            <p className="small muted">
                                Người mua: {sale.recipientName}
                                {sale.recipientPhone ? ` · ${sale.recipientPhone}` : ""} ·{" "}
                                {deliveryName(sale.fulfillmentMethod)}
                                {sale.meetupLocation ? ` · ${sale.meetupLocation}` : ""}
                            </p>
                            {sale.buyerNote.length > 0 && (
                                <p className="small">Ghi chú: {sale.buyerNote.join(" ")}</p>
                            )}
                            <div className="action-row">
                                <Link className="button secondary" href={`/orders/${sale.id}`}>
                                    Chi tiết đơn
                                </Link>
                                {sale.actions.includes("confirm") && (
                                    <button
                                        className="button primary"
                                        disabled={!!busy}
                                        onClick={() => act(sale, "confirm")}
                                    >
                                        Xác nhận đơn
                                    </button>
                                )}
                                {sale.actions.includes("handover") && (
                                    <button
                                        className="button primary"
                                        disabled={!!busy}
                                        onClick={() => act(sale, "handover")}
                                    >
                                        Đã giao / gặp người mua
                                    </button>
                                )}
                                {sale.actions.includes("cancel") && (
                                    <button
                                        className="button secondary"
                                        disabled={!!busy}
                                        onClick={() => act(sale, "cancel")}
                                    >
                                        {sale.status === "pending" ? "Từ chối đơn" : "Hủy đơn"}
                                    </button>
                                )}
                                {sale.status === "completed" && (
                                    <button
                                        className="button primary"
                                        disabled={sale.reviewed}
                                        onClick={() => setReviewing(sale)}
                                    >
                                        {sale.reviewed ? "Đã đánh giá" : "Đánh giá người mua"}
                                    </button>
                                )}
                            </div>
                        </article>
                    ))}
                </div>
            ) : (
                <EmptyState title="Bạn chưa có đơn bán">
                    Các đơn mới sẽ xuất hiện tại đây.
                </EmptyState>
            )}
            {reviewing && (
                <ReviewDialog
                    order={reviewing}
                    onClose={() => setReviewing(null)}
                    onDone={() => set(sales.map((s) => (s.id === reviewing.id ? { ...s, reviewed: true } : s)))}
                />
            )}
        </div>
    );
}
