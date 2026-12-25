"use client";

import { Heart } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMock } from "@/mocks/store";
import type { Listing } from "@/mocks/data";
import { ProductGrid } from "@/features/products/components/product-card";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { SavedSearchesPanel } from "./components/saved-searches-panel";
import "./components/saved-searches.css";
import { fetchFavorites } from "@/lib/favorites/client";

export function SavedScreen() {
  return (
    <AuthGate title="Đăng nhập để xem sản phẩm đã lưu">
      <SavedContent />
    </AuthGate>
  );
}

function SavedContent() {
  const { saved, savedLoaded } = useMock();
  const [items, setItems] = useState<Listing[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const page = await fetchFavorites();
      if (mine !== generation.current) return;
      setItems(page.items);
      setCursor(page.nextCursor);
      setError("");
    } catch (failure) {
      if (mine === generation.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Chưa tải được danh sách đã lưu.",
        );
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void reload(), 0);
    // Pick up hearts changed on another device when the tab regains focus.
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(first);
      generation.current += 1;
      window.removeEventListener("focus", onFocus);
    };
  }, [reload]);

  async function more() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchFavorites(cursor);
      setItems((current) => [
        ...current,
        ...page.items.filter((item) => !current.some((c) => c.id === item.id)),
      ]);
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Chưa tải thêm được.",
      );
    } finally {
      setLoadingMore(false);
    }
  }

  if (loading) return <LoadingScreen />;
  // Hide listings the user just unsaved from this page.
  const visible = savedLoaded
    ? items.filter((item) => saved.includes(item.id))
    : items;

  return (
    <div className="container page">
      <nav className="small muted" aria-label="Đường dẫn">
        <Link href="/">Trang chủ</Link> / Sản phẩm đã lưu
      </nav>
      <div className="section-heading">
        <div>
          <h1
            style={{
              margin: 0,
              fontSize: "2.125rem",
              letterSpacing: "-0.01em",
            }}
          >
            Sản phẩm đã lưu
          </h1>
          {visible.length > 0 && (
            <p className="muted small" style={{ margin: "0.25rem 0 0" }}>
              {visible.length}
              {cursor ? "+" : ""} sản phẩm
            </p>
          )}
        </div>
      </div>
      <SavedSearchesPanel />
      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <button type="button" className="plain-button" onClick={reload}>
            Thử lại
          </button>
        </p>
      )}
      {visible.length > 0 ? (
        <>
          <ProductGrid items={visible} headingLevel={2} />
          {cursor && (
            <button
              type="button"
              className="button secondary"
              onClick={more}
              disabled={loadingMore}
            >
              {loadingMore ? "Đang tải…" : "Xem thêm"}
            </button>
          )}
        </>
      ) : (
        !error && (
          <EmptyState icon={Heart} title="Chưa có sản phẩm nào được lưu">
            Nhấn biểu tượng trái tim trên sản phẩm để lưu lại và xem sau.
          </EmptyState>
        )
      )}
    </div>
  );
}
