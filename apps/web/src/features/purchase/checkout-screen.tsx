"use client";
import { realProductId, getProduct } from "@/lib/products/client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

import { useRouter, useSearchParams } from "next/navigation";

import { money, type Listing } from "@/mocks/data";
import { useMock } from "@/mocks/store";
import { InfoNote } from "@/components/ui/info-note";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { EmptyState } from "@/components/ui/empty-state";
import { OrderRequestError, placeOrder } from "@/lib/orders/client";
import { Dialog } from "@/components/ui/dialog";
import { productHref } from "@/lib/products/public";
import { PriceLines } from "@/features/purchase/components/order-summary";
import { IN_DEVELOPMENT, PAYMENT_OPTIONS } from "@/features/purchase/order-format";

export function CheckoutScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const store = useMock();
  const productId = params.get("product") ?? "";
  const real = realProductId(productId);
  const [product, setProduct] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(real);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [priceChange, setPriceChange] = useState<{ from: number; to: number } | null>(null);
  const touched = useRef(false);
  // One key per checkout attempt: a double click or retry can never create two orders.
  const idempotencyKey = useRef(crypto.randomUUID());
  const user = store.user;

  useEffect(() => {
    if (!real) return;
    let active = true;
    getProduct(productId)
      .then((value) => {
        if (!active) return;
        setProduct(value);
        setPlace((current) => current || value.location);
      })
      .catch(() => {})
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [productId, real]);
  useEffect(() => {
    if (touched.current || !user) return;
    setName((current) => current || user.displayName);
    setPhone((current) => current || user.phone);
  }, [user]);

  if (!real)
    return (
      <div className="container page">
        <EmptyState title="Sản phẩm mẫu chưa thể đặt hàng">
          Chỉ các tin đăng thật mới có thể đặt mua.
        </EmptyState>
        <Link href="/browse" className="button secondary">
          Xem sản phẩm
        </Link>
      </div>
    );
  if (loading || !store.ready) return <LoadingScreen />;
  if (!product)
    return (
      <div className="container page">
        <EmptyState title="Không tìm thấy sản phẩm">
          Sản phẩm có thể đã bị gỡ hoặc đã bán.
        </EmptyState>
      </div>
    );
  const current = product;
  const meetupOnly = current.deliveryModes?.includes("meetup") ?? true;

  function submit(event: FormEvent) {
    event.preventDefault();
    order(current.price);
  }
  function order(expectedPrice: number) {
    if (submitting) return;
    setError("");
    if (current.sold) {
      setError("Sản phẩm đã bán. Hãy chọn món khác.");
      return;
    }
    // Signed-out buyers log in first; their profile then fills empty fields.
    store.requireAuth(async (buyer) => {
      const recipientName = name.trim() || buyer.displayName;
      const recipientPhone = phone.trim() || buyer.phone;
      if (!recipientName || !/^\+?[0-9]{9,15}$/.test(recipientPhone)) {
        setError("Nhập họ tên và số điện thoại hợp lệ để người bán liên hệ.");
        return;
      }
      if (buyer.id === current.sellerId) {
        setError("Bạn không thể mua tin đăng của chính mình.");
        return;
      }
      setSubmitting(true);
      try {
        const order = await placeOrder({
          idempotencyKey: idempotencyKey.current,
          productId: current.id,
          recipientName,
          recipientPhone,
          meetupLocation: place.trim(),
          note: note.trim(),
          expectedPrice,
        });
        store.notify("Đã gửi đơn cho người bán.");
        router.push(`/orders/${order.id}?created=1`);
      } catch (cause) {
        if (cause instanceof OrderRequestError && cause.code === "PRICE_CHANGED") {
          const price =
            cause.currentPrice ??
            (await getProduct(current.id).then((value) => value.price, () => undefined));
          if (price !== undefined) {
            setProduct({ ...current, price });
            setPriceChange({ from: expectedPrice, to: price });
            setSubmitting(false);
            return;
          }
        }
        setError(cause instanceof Error ? cause.message : "Chưa tạo được đơn.");
        setSubmitting(false);
      }
    });
  }
  return (
    <div className="container page purchase-page purchase-checkout">
      <div className="purchase-heading">
        <Link className="purchase-back" href={productHref(current)}>
          ‹ Quay lại sản phẩm
        </Link>
        <h1>Kiểm tra đơn hàng</h1>
      </div>
      <form className="purchase-checkout-grid" onSubmit={submit} noValidate>
        <div className="purchase-form-sections">
          <section className="purchase-card">
            <h2>1. Thông tin liên hệ</h2>
            <div className="field">
              <label htmlFor="checkout-name">Họ tên</label>
              <input
                id="checkout-name"
                value={name}
                maxLength={200}
                onChange={(e) => {
                  touched.current = true;
                  setName(e.target.value);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="checkout-phone">Số điện thoại</label>
              <input
                id="checkout-phone"
                inputMode="tel"
                value={phone}
                maxLength={16}
                onChange={(e) => {
                  touched.current = true;
                  setPhone(e.target.value);
                }}
              />
            </div>
            <p className="purchase-help">
              Người bán chỉ thấy số điện thoại sau khi xác nhận đơn.
            </p>
          </section>
          <section className="purchase-card">
            <h2>2. Cách nhận sản phẩm</h2>
            <div className="purchase-options" role="group" aria-label="Cách nhận sản phẩm">
              <label className="choice selected">
                <input type="radio" name="delivery" checked readOnly />
                <span>
                  <strong>Gặp trực tiếp</strong>
                  <small>Kiểm tra món đồ khi nhận</small>
                </span>
              </label>
              {current.deliveryModes?.includes("shipping") && (
                <button
                  type="button"
                  className="choice"
                  onClick={() => store.notify(IN_DEVELOPMENT)}
                >
                  <span>
                    <strong>Giao hàng</strong>
                    <small>Đang phát triển</small>
                  </span>
                </button>
              )}
            </div>
            {!meetupOnly && (
              <p className="error">Sản phẩm này chưa hỗ trợ gặp trực tiếp.</p>
            )}
            <div className="field">
              <label htmlFor="checkout-place">Địa điểm gặp mong muốn</label>
              <input
                id="checkout-place"
                value={place}
                maxLength={500}
                onChange={(e) => setPlace(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="purchase-note">
                Ghi chú cho người bán (không bắt buộc)
              </label>
              <textarea
                id="purchase-note"
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ví dụ: tôi rảnh sau 18h các ngày trong tuần."
              />
            </div>
          </section>
          <section className="purchase-card">
            <h2>3. Cách thanh toán</h2>
            <div className="purchase-options" role="group" aria-label="Cách thanh toán">
              {PAYMENT_OPTIONS.map((option) =>
                option.live ? (
                  <label className="choice selected" key={option.id}>
                    <input type="radio" name="payment" checked readOnly />
                    <span>
                      <strong>{option.label}</strong>
                      <small>{option.hint}</small>
                    </span>
                  </label>
                ) : (
                  <button
                    type="button"
                    className="choice"
                    key={option.id}
                    onClick={() => store.notify(IN_DEVELOPMENT)}
                  >
                    <span>
                      <strong>{option.label}</strong>
                      <small>Đang phát triển</small>
                    </span>
                  </button>
                ),
              )}
            </div>
            <InfoNote>
              Hiện chỉ hỗ trợ tiền mặt khi gặp trực tiếp. Không chuyển tiền
              trước cho người bán.
            </InfoNote>
          </section>
        </div>
        <aside className="purchase-card purchase-summary">
          <div className="purchase-card-heading">
            <h2>Đơn hàng của bạn</h2>
            <span className="small muted">1 sản phẩm</span>
          </div>
          <div className="purchase-product">
            <div>
              <strong>{current.name}</strong>
              <span>Người bán: {current.seller}</span>
              <span>{current.condition} · Số lượng: 1</span>
              <b>{money(current.price)}</b>
            </div>
          </div>
          <PriceLines price={current.price} shippingFee={0} platformFee={0} />
          <div className="purchase-total">
            <strong>Tổng thanh toán</strong>
            <b>{money(current.price)}</b>
          </div>
          <p className="purchase-help">
            Bằng việc xác nhận, bạn đồng ý với{" "}
            <Link href="/help?topic=terms">Điều khoản sử dụng</Link> và chính
            sách giao dịch của ReOwn.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {current.sold && (
            <p className="error">Sản phẩm đã bán. Hãy chọn món khác.</p>
          )}
          <div className="checkout-action">
            <div className="checkout-mobile-total">
              <span>Tổng thanh toán</span>
              <strong>{money(current.price)}</strong>
            </div>
            <button
              className="button primary full"
              disabled={submitting || current.sold || !meetupOnly}
              type="submit"
            >
              {submitting ? "Đang gửi đơn…" : "Đặt mua (trả tiền mặt khi gặp)"}
            </button>
          </div>
        </aside>
      </form>
      {priceChange && (
        <Dialog title="Giá sản phẩm đã thay đổi" onClose={() => setPriceChange(null)}>
          <div className="stack">
            <h2>Giá sản phẩm đã thay đổi</h2>
            <p>
              Giá bạn đã xem: <s>{money(priceChange.from)}</s>. Giá mới:{" "}
              <strong>{money(priceChange.to)}</strong>.
            </p>
            <p className="small muted">Đơn chưa được tạo. Bạn chỉ đặt mua khi đồng ý giá mới.</p>
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setPriceChange(null);
                order(priceChange.to);
              }}
            >
              Đồng ý giá mới và đặt mua
            </button>
            <button type="button" className="button secondary" onClick={() => setPriceChange(null)}>
              Chưa đặt
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
