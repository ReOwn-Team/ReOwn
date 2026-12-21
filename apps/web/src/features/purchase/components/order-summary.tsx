"use client";

import Image from "next/image";

import { money } from "@/mocks/data";
import { statusLabel, type ApiOrder } from "@/lib/orders/client";

type Snapshot = ApiOrder["product"];

export function ProductLine({
  product,
  condition = product.condition,
}: {
  product: Snapshot;
  condition?: string;
}) {
  return (
    <div className="purchase-product">
      {product.image ? (
        <Image src={product.image} alt="" width={112} height={100} unoptimized />
      ) : (
        <span aria-hidden="true" style={{ width: 112, height: 100 }} />
      )}
      <div>
        <strong>{product.title}</strong>
        <span>Người bán: {product.seller.displayName}</span>
        <span>{condition} · Số lượng: 1</span>
        <b>{money(product.price)}</b>
      </div>
    </div>
  );
}

export function PriceLines({
  price,
  shippingFee,
  platformFee,
}: {
  price: number;
  shippingFee: number;
  platformFee: number;
}) {
  return (
    <dl className="purchase-prices">
      <div>
        <dt>Giá sản phẩm</dt>
        <dd>{money(price)}</dd>
      </div>
      <div>
        <dt>Phí giao nhận</dt>
        <dd>{money(shippingFee)}</dd>
      </div>
      <div>
        <dt>Phí nền tảng</dt>
        <dd>{money(platformFee)}</dd>
      </div>
    </dl>
  );
}

export function StatusBadge({ status }: { status: ApiOrder["status"] }) {
  return (
    <span
      className={`badge ${status === "completed" ? "success" : status === "cancelled" || status === "disputed" ? "danger" : status === "pending" ? "neutral" : ""}`}
    >
      {statusLabel[status]}
    </span>
  );
}
