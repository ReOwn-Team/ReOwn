"use client";

import { useState } from "react";
import Link from "next/link";

import { useSearchParams } from "next/navigation";
import { Check, Clock3 } from "lucide-react";
import { money } from "@/mocks/data";
import { useMock } from "@/mocks/store";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { Dialog } from "@/components/ui/dialog";
import { DemoNote } from "@/components/ui/demo-note";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useOrder } from "@/lib/orders/hooks";
import {
  orderAction,
  statusLabel,
  type OrderAction,
  type OrderStatus,
} from "@/lib/orders/client";
import { deliveryName, paymentName } from "@/features/purchase/order-format";
import {
  PriceLines,
  ProductLine,
  StatusBadge,
} from "@/features/purchase/components/order-summary";
import { StartChatButton } from "@/features/chat/start-chat-button";
import { ReviewDialog } from "@/features/purchase/components/review-dialog";
import { productHref } from "@/lib/products/public";

const formatTime = (value: string) =>
  new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

export function OrderDetailScreen({ id }: { id: string }) {
  return (
    <AuthGate title="Đăng nhập để xem đơn hàng">
      <OrderDetail id={id} />
    </AuthGate>
  );
}
const steps: OrderStatus[] = ["pending", "confirmed", "handed_over", "completed"];

function OrderDetail({ id }: { id: string }) {
  const params = useSearchParams();
  const store = useMock();
  const { data: order, loading, error, set } = useOrder(id);
  const [dialog, setDialog] = useState<"cancel" | "dispute" | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  if (loading && !order) return <LoadingScreen />;
  if (!order)
    return (
      <div className="container page">
        <EmptyState title="Không tìm thấy đơn hàng">
          {error || "Đơn có thể không tồn tại hoặc không thuộc về bạn."}
        </EmptyState>
      </div>
    );
  const current = order;
  async function run(action: OrderAction, body?: { reason: string }) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      set(await orderAction(id, action, body));
      setDialog(null);
      setReason("");
      store.notify(`Đơn hàng: ${action === "cancel" ? "đã hủy" : action === "receive" ? "hoàn tất" : "đã cập nhật"}.`);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Chưa xử lý được.");
    } finally {
      setBusy(false);
    }
  }
  const created = params.get("created") === "1" && current.status === "pending";
  const active = steps.indexOf(current.status);
  const isBuyer = current.role === "buyer";
  const can = (action: OrderAction) => current.actions.includes(action);
  const alreadyReviewed = current.reviewed || reviewed;
  return (
    <div className="container page purchase-page">
      {created ? (
        <section className="purchase-card order-created">
          <Clock3 size={32} aria-hidden="true" />
          <span className="small muted">MÃ ĐƠN · {current.orderCode}</span>
          <h1>Đơn đã được gửi cho người bán.</h1>
          <p className="muted">
            Người bán sẽ xác nhận đơn. Sau đó hai bên gặp trực tiếp, bạn kiểm tra
            món đồ và trả tiền mặt.
          </p>
          <p>Chờ người bán xác nhận · Chưa có khoản thanh toán nào</p>
          <div className="action-row">
            <Link className="button secondary" href="/browse">
              Tiếp tục khám phá
            </Link>
            <Link className="button secondary" href={`/orders/${id}`}>
              Theo dõi đơn hàng
            </Link>
          </div>
        </section>
      ) : (
        <>
          <Link className="purchase-back" href={isBuyer ? "/orders" : "/sales"}>
            ‹ {isBuyer ? "Đơn hàng của tôi" : "Đơn bán"}
          </Link>
          <div className="section-heading">
            <div>
              <h1>Đơn hàng {current.orderCode}</h1>
              <p className="small muted">
                1 sản phẩm · {paymentName()} ·{" "}
                {deliveryName(current.fulfillmentMethod)}
              </p>
            </div>
            <StatusBadge status={current.status} />
          </div>
          <section className="purchase-card">
            <h2>Tiến trình đơn hàng</h2>
            {current.status === "cancelled" ? (
              <p>
                Đơn đã hủy
                {current.cancelledByRole
                  ? ` bởi ${current.cancelledByRole === "buyer" ? "người mua" : "người bán"}`
                  : ""}
                {current.cancellationReason
                  ? `: ${
                      current.cancellationReason === "reservation_expired"
                        ? "người bán không phản hồi kịp thời hạn"
                        : current.cancellationReason.startsWith("admin: ")
                          ? `quản trị viên đóng tranh chấp (${current.cancellationReason.slice(7)})`
                          : current.cancellationReason
                    }`
                  : ""}
                .
              </p>
            ) : current.status === "disputed" ? (
              <p>
                Đơn đang tranh chấp. Quản trị viên sẽ xem xét và liên hệ hai bên.
              </p>
            ) : (
              <ol className="tracking-steps">
                {steps.map((step, index) => (
                  <li
                    key={step}
                    className={index <= active ? "done" : ""}
                    aria-current={index === active ? "step" : undefined}
                  >
                    <span className="step-number">
                      {index < active ? (
                        <Check size={14} />
                      ) : (
                        String(index + 1).padStart(2, "0")
                      )}
                    </span>
                    <strong>{statusLabel[step]}</strong>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
      <div className="two-column">
        <div className="stack">
          <section className="purchase-card">
            <h2>Sản phẩm trong đơn</h2>
            <ProductLine product={current.product} />
            <Link
              className="button secondary"
              href={productHref({ id: current.productId, slug: current.productSlug ?? undefined })}
            >
              Xem sản phẩm
            </Link>
          </section>
          <section className="purchase-card">
            <h2>Thông tin gặp mặt</h2>
            <p>
              <strong>{current.recipientName}</strong>
              {current.recipientPhone ? ` · ${current.recipientPhone}` : ""}
            </p>
            {!current.recipientPhone && (
              <p className="small muted">
                Số điện thoại người mua hiển thị sau khi bạn xác nhận đơn.
              </p>
            )}
            <p className="purchase-help">
              {deliveryName(current.fulfillmentMethod)}
              {current.meetupLocation ? ` · ${current.meetupLocation}` : ""}
            </p>
            <p className="small">
              Ghi chú: {current.buyerNote.join(" ") || "Không có"}
            </p>
          </section>
          <section className="purchase-card">
            <h2>Cập nhật đơn hàng</h2>
            <strong>{statusLabel[current.status]}</strong>
            <time className="small muted" dateTime={current.createdAt}>
              Tạo lúc {formatTime(current.createdAt)}
            </time>
            {current.completedAt && (
              <time className="small muted" dateTime={current.completedAt}>
                Hoàn tất lúc {formatTime(current.completedAt)}
              </time>
            )}
          </section>
        </div>
        <div className="stack">
          <section className="purchase-card">
            <h2>Thanh toán</h2>
            <PriceLines
              price={current.itemPrice}
              shippingFee={current.shippingFee}
              platformFee={current.platformFee}
            />
            <div className="purchase-total">
              <strong>
                {current.paymentStatus === "paid" ? "Đã thanh toán" : "Cần thanh toán"}
              </strong>
              <b>{money(current.totalPrice)}</b>
            </div>
            <p className="purchase-help">
              Tiền mặt, trả trực tiếp cho người bán khi gặp. ReOwn không giữ hay
              chuyển tiền.
            </p>
            {failure && (
              <p className="error" role="alert">
                {failure}
              </p>
            )}
            {can("confirm") && (
              <button className="button primary full" disabled={busy} onClick={() => run("confirm")}>
                Xác nhận đơn
              </button>
            )}
            {can("handover") && (
              <button className="button primary full" disabled={busy} onClick={() => run("handover")}>
                Đã giao / gặp người mua
              </button>
            )}
            {can("receive") && (
              <button className="button primary full" disabled={busy} onClick={() => run("receive")}>
                Đã nhận hàng và trả tiền
              </button>
            )}
            {isBuyer && current.status === "confirmed" && current.buyerCanReceiveAt && (
              <p className="purchase-help" data-testid="receive-window">
                {can("receive")
                  ? "Người bán chưa bấm đã giao/gặp. Nếu bạn đã nhận hàng và trả tiền, bạn có thể tự xác nhận."
                  : `Chờ người bán bấm đã giao/gặp. Nếu người bán không bấm, bạn có thể tự xác nhận đã nhận từ ${formatTime(current.buyerCanReceiveAt)}.`}
              </p>
            )}
            {current.status === "completed" && (
              <button
                className="button primary full"
                disabled={alreadyReviewed}
                onClick={() => setReview(true)}
              >
                {alreadyReviewed ? "Đã đánh giá" : "Đánh giá giao dịch"}
              </button>
            )}
            {can("dispute") && (
              <button className="plain-button" onClick={() => setDialog("dispute")}>
                Báo cáo tranh chấp
              </button>
            )}
            {can("cancel") && (
              <button className="plain-button" onClick={() => setDialog("cancel")}>
                Hủy đơn hàng
              </button>
            )}
            <DemoNote>
              Các cách thanh toán khác (ví điện tử, chuyển khoản, trả góp) đang
              phát triển.
            </DemoNote>
          </section>
          <section className="purchase-card">
            <h2>{isBuyer ? "Người bán" : "Người mua"}</h2>
            <div className="seller-identity">
              <span className="seller-avatar">
                {(isBuyer ? current.product.seller.displayName : current.recipientName).charAt(0)}
              </span>
              <div>
                <strong>
                  {isBuyer ? current.product.seller.displayName : current.recipientName}
                </strong>
              </div>
            </div>
            <Link
              className="text-link"
              href={`/sellers/${isBuyer ? current.sellerId : current.buyerId}`}
            >
              Xem hồ sơ &amp; đánh giá →
            </Link>
            <StartChatButton
              productId={current.productId}
              counterpartId={isBuyer ? current.sellerId : current.buyerId}
              buyerId={isBuyer ? undefined : current.buyerId}
              label={isBuyer ? "Nhắn người bán" : "Nhắn người mua"}
            />
          </section>
        </div>
      </div>
      {dialog && (
        <Dialog
          title={dialog === "cancel" ? "Hủy đơn hàng" : "Báo cáo tranh chấp"}
          onClose={() => setDialog(null)}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog === "dispute" && reason.trim().length < 10) {
                setFailure("Hãy mô tả vấn đề (ít nhất 10 ký tự).");
                return;
              }
              void run(dialog, reason.trim() ? { reason: reason.trim() } : undefined);
            }}
          >
            <h2>
              {dialog === "cancel"
                ? `Hủy đơn ${current.orderCode}?`
                : "Mô tả vấn đề với giao dịch"}
            </h2>
            <div className="field">
              <label htmlFor="order-reason">
                {dialog === "cancel" ? "Lý do (không bắt buộc)" : "Nội dung tranh chấp"}
              </label>
              <textarea
                id="order-reason"
                maxLength={dialog === "cancel" ? 500 : 2000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            {failure && (
              <p className="error" role="alert">
                {failure}
              </p>
            )}
            <button className="button danger" disabled={busy}>
              {dialog === "cancel" ? "Xác nhận hủy đơn" : "Gửi báo cáo"}
            </button>
            <button className="button secondary" type="button" onClick={() => setDialog(null)}>
              Quay lại
            </button>
          </form>
        </Dialog>
      )}
      {review && (
        <ReviewDialog
          order={current}
          onClose={() => setReview(false)}
          onDone={() => setReviewed(true)}
        />
      )}
    </div>
  );
}
