"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/primitives/button";
import { fetchProductsPage } from "@/lib/products/client";
import { cardToProduct } from "@/lib/products/public";
import type { Product } from "@/mocks/data";
import { ProductGrid } from "./product-card";

/**
 * Server-rendered first page, then cursor pages on scroll. Remount it with a
 * new `key` whenever the filters change.
 */
export function InfiniteProductGrid({
    initialItems,
    initialCursor,
    query,
    headingLevel = 3,
    onCount,
}: {
    initialItems: Product[];
    initialCursor: string | null;
    /** API query string without cursor. */
    query: string;
    headingLevel?: 2 | 3;
    onCount?: (count: number, done: boolean) => void;
}) {
    const [items, setItems] = useState(initialItems);
    const [cursor, setCursor] = useState(initialCursor);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(false);
    const busy = useRef(false);
    const sentinel = useRef<HTMLDivElement>(null);

    const more = useCallback(async () => {
        if (!cursor || busy.current) return;
        busy.current = true;
        setLoading(true);
        setError(false);
        try {
            const params = new URLSearchParams(query);
            params.set("cursor", cursor);
            const page = await fetchProductsPage(params);
            setItems((current) => {
                const seen = new Set(current.map((item) => item.id));
                return [
                    ...current,
                    ...page.items
                        .filter((card) => !seen.has(card.id))
                        .map((card) => cardToProduct(card)),
                ];
            });
            setCursor(page.nextCursor);
        } catch {
            setError(true);
        } finally {
            busy.current = false;
            setLoading(false);
        }
    }, [cursor, query]);

    useEffect(() => {
        onCount?.(items.length, cursor === null);
    }, [items.length, cursor, onCount]);

    useEffect(() => {
        const element = sentinel.current;
        if (!element || !cursor || error) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) void more();
            },
            { rootMargin: "600px 0px" },
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [cursor, error, more]);

    return (
        <>
            <ProductGrid items={items} headingLevel={headingLevel} />
            {cursor && (
                <div ref={sentinel} className="browse-more">
                    {error ? (
                        <>
                            <p className="small muted" role="alert">
                                Chưa tải thêm được sản phẩm.
                            </p>
                            <Button variant="outline" onClick={() => void more()}>
                                Thử lại
                            </Button>
                        </>
                    ) : (
                        <Button
                            variant="outline"
                            disabled={loading}
                            onClick={() => void more()}
                        >
                            {loading ? "Đang tải…" : "Xem thêm"}
                        </Button>
                    )}
                </div>
            )}
        </>
    );
}
