"use client";

import { FilterTabs } from "@/components/ui/filter-tabs";
import { useState } from "react";
import Link from "next/link";

import { money } from "@/mocks/data";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useOrders } from "@/lib/orders/hooks";
import { statusLabel, type ApiOrder } from "@/lib/orders/client";
import { deliveryName, paymentName } from "@/features/purchase/order-format";
import {
    ProductLine,
    StatusBadge,
} from "@/features/purchase/components/order-summary";
import { ReviewDialog } from "@/features/purchase/components/review-dialog";

type Filter = ApiOrder["status"] | "all";
const filters: Filter[] = [
    "all",
    "pending",
    "confirmed",
    "handed_over",
    "completed",
    "cancelled",
    "disputed",
];
export function OrdersScreen() {
    return (
        <AuthGate loadingVariant="list" title="Đăng nhập để xem đơn mua">
            <OrdersContent />
        </AuthGate>
    );
}
function OrdersContent() {
    const { data, loading, error, reload } = useOrders("buyer");
    const [filter, setFilter] = useState<Filter>("all");
    const [reviewing, setReviewing] = useState<ApiOrder | null>(null);
    const [reviewed, setReviewed] = useState<Set<string>>(new Set());
    if (loading && !data) return <LoadingScreen />;
    const orders = data ?? [];
    const visible = orders.filter((o) => filter === "all" || o.status === filter);
    return (
        <div className="container page purchase-page">
            <p className="muted">
                Theo dõi món đồ bạn đã mua, từ lúc đặt hàng đến khi nhận được.
            </p>
            {error && (
                <p className="error" role="alert">
                    {error}{" "}
                    <button className="plain-button" onClick={reload}>
                        Thử lại
                    </button>
                </p>
            )}
            <FilterTabs
                value={filter}
                onValueChange={setFilter}
                label="Lọc đơn mua"
                items={filters.map((value) => ({
                    value,
                    label: value === "all" ? "Tất cả" : statusLabel[value],
                    count: orders.filter(
                        (order) => value === "all" || order.status === value,
                    ).length,
                }))}
            />
            <div className="stack">
                {visible.length ? (
                    visible.map((order) => (
                        <article
                            className="purchase-card order-list-card"
                            key={order.id}
                        >
                            <div className="purchase-card-heading">
                                <span className="small muted">
                                    {order.orderCode}
                                </span>
                                <StatusBadge status={order.status} />
                            </div>
                            <div className="order-list-main">
                                <ProductLine product={order.product} />
                                <div className="order-list-total">
                                    <span className="small muted">
                                        Tổng thanh toán
                                    </span>
                                    <b>{money(order.totalPrice)}</b>
                                </div>
                            </div>
                            <div className="order-list-actions">
                                <p className="small muted">
                                    {paymentName()} ·{" "}
                                    {deliveryName(order.fulfillmentMethod)}
                                </p>
                                <div className="action-row">
                                    <Link
                                        href={`/orders/${order.id}`}
                                        className="button secondary"
                                    >
                                        Chi tiết đơn
                                    </Link>
                                    {order.status === "completed" && (
                                        <button
                                            className="button primary"
                                            disabled={order.reviewed || reviewed.has(order.id)}
                                            onClick={() => setReviewing(order)}
                                        >
                                            {order.reviewed || reviewed.has(order.id)
                                                ? "Đã đánh giá"
                                                : "Đánh giá giao dịch"}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </article>
                    ))
                ) : (
                    <EmptyState title="Chưa có đơn hàng ở trạng thái này">
                        Đổi bộ lọc để xem các đơn khác.
                    </EmptyState>
                )}
            </div>
            {reviewing && (
                <ReviewDialog
                    order={reviewing}
                    onClose={() => setReviewing(null)}
                    onDone={() =>
                        setReviewed((current) =>
                            new Set(current).add(reviewing.id),
                        )
                    }
                />
            )}
        </div>
    );
}
