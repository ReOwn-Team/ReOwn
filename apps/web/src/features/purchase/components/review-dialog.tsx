"use client";

import { useState } from "react";

import { Star } from "lucide-react";
import { useMock } from "@/mocks/store";
import { Dialog } from "@/components/ui/dialog";
import { reviewOrder, type ApiOrder, type ApiReview } from "@/lib/orders/client";
import { ProductLine } from "@/features/purchase/components/order-summary";

export function ReviewDialog({
  order,
  onClose,
  onDone,
}: {
  order: ApiOrder;
  onClose: () => void;
  onDone: (review: ApiReview) => void;
}) {
  const { notify } = useMock();
  const [stars, setStars] = useState(0);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const target = order.role === "buyer" ? "người bán" : "người mua";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!stars || busy) return;
    setBusy(true);
    setError("");
    try {
      const review = await reviewOrder(order.id, {
        rating: stars,
        comment: text.trim(),
      });
      notify("Đã gửi đánh giá.");
      onDone(review);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa gửi được đánh giá.");
      setBusy(false);
    }
  }
  return (
    <Dialog title="Đánh giá giao dịch" onClose={onClose}>
      <form className="stack review-form" onSubmit={submit}>
        <p className="eyebrow">Giao dịch đã hoàn tất</p>
        <h2>Giao dịch này thế nào?</h2>
        <div className="purchase-info">
          <ProductLine product={order.product} />
        </div>
        <fieldset className="field">
          <legend>Bạn đánh giá {target} bao nhiêu sao?</legend>
          <div className="rating-stars">
            {[1, 2, 3, 4, 5].map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="rating"
                  value={value}
                  checked={stars === value}
                  onChange={() => setStars(value)}
                  aria-label={`${value} sao`}
                />
                <Star
                  size={30}
                  fill={value <= stars ? "currentColor" : "none"}
                  aria-hidden="true"
                />
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor="review-text">Nhận xét của bạn</label>
          <textarea
            id="review-text"
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Điều gì khiến bạn hài lòng hoặc cần cải thiện?"
          />
          <span className="small muted">{text.length}/500</span>
        </div>
        <p className="small muted">
          Nhận xét hiển thị cùng tên của bạn. Không chia sẻ số điện thoại hoặc
          địa chỉ.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="button primary" disabled={!stars || busy}>
          {busy ? "Đang gửi…" : "Gửi đánh giá"}
        </button>
      </form>
    </Dialog>
  );
}
