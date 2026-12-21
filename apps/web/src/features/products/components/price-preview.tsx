"use client";

import { useState } from "react";
import { money } from "@/lib/products/format";
import "./price-preview.css";

/** Cash only for now; installments are announced as in development. */
export function PricePreview({ price }: { price: number }) {
  const [soon, setSoon] = useState(false);
  return (
    <section className="price-preview" aria-label="Giá và cách thanh toán">
      <div className="price-preview-price">
        <span>Giá bán</span>
        <strong className="detail-price">{money(price)}</strong>
        <p>Chưa gồm phí giao nhận</p>
      </div>
      <div className="price-preview-controls">
        <h2>Cách thanh toán</h2>
        <div
          className="price-preview-methods"
          role="radiogroup"
          aria-label="Cách thanh toán"
        >
          <label className="is-selected">
            <input
              type="radio"
              name="product-payment"
              checked
              onChange={() => setSoon(false)}
            />
            <span>Tiền mặt</span>
          </label>
          <label>
            <input
              type="radio"
              name="product-payment"
              checked={false}
              onChange={() => setSoon(true)}
            />
            <span>Trả góp</span>
          </label>
        </div>
        {soon && (
          <p className="small muted" role="status">
            Trả góp đang phát triển. Hiện bạn thanh toán bằng tiền mặt khi nhận
            hàng.
          </p>
        )}
      </div>
    </section>
  );
}
