"use client";

import { Heart } from "lucide-react";
import Link from "next/link";
import { useMock } from "@/mocks/store";
import { ProductGrid } from "@/features/products/components/product-card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";

export function SavedScreen() {
  const { saved, catalog, ready } = useMock();
  const products = catalog;
  if (!ready) return <LoadingScreen />;
  const items = saved
    .map((id) => products.find((p) => p.id === id))
    .filter(Boolean) as typeof products;

  return (
    <div className="container page saved-page">
      <nav className="small muted" aria-label="Đường dẫn">
        <Link href="/">Trang chủ</Link> / Sản phẩm đã lưu
      </nav>
      <header className="section-heading">
        <h1>Sản phẩm đã lưu</h1>
        <span className="muted" role="status">{items.length} sản phẩm</span>
      </header>
      {items.length > 0 ? (
        <ProductGrid items={items} headingLevel={2} />
      ) : (
        <EmptyState icon={Heart} title="Chưa có sản phẩm nào được lưu">
          Nhấn biểu tượng trái tim trên sản phẩm để lưu lại và xem sau.
        </EmptyState>
      )}
    </div>
  );
}
