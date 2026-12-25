"use client";

import {
    ToggleGroup,
    ToggleGroupItem,
} from "@/components/primitives/toggle-group";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import { money } from "@/lib/products/format";
import { CATEGORIES } from "@/lib/products/taxonomy";
import { fetchProductsPage } from "@/lib/products/client";
import { cardToProduct, productHref } from "@/lib/products/public";
import type { Product } from "@/mocks/data";
import { ProductGrid } from "@/features/products/components/product-card";
import { HackathonStrip } from "./components/hackathon-strip";
import { ProductShelf } from "./components/product-shelf";

const categories = ["Tất cả", ...CATEGORIES];

/** Fetches a short list for the interactive chips/budget widgets. */
function useProducts(
    initial: Product[],
    params: string | null,
): { items: Product[]; failed: boolean } {
    const [loaded, setLoaded] = useState<{
        params: string;
        items: Product[] | null;
    } | null>(null);
    useEffect(() => {
        if (params === null) return;
        let active = true;
        fetchProductsPage(new URLSearchParams(params))
            .then((page) => {
                if (active)
                    setLoaded({
                        params,
                        items: page.items.map((card) => cardToProduct(card)),
                    });
            })
            .catch(() => {
                if (active) setLoaded({ params, items: null });
            });
        return () => {
            active = false;
        };
    }, [params]);
    if (params === null || loaded?.params !== params)
        return { items: params === null ? initial : [], failed: false };
    return { items: loaded.items ?? [], failed: loaded.items === null };
}

export function HomeScreen({
    newest,
    featured,
    budgetPicks,
    unavailable,
}: {
    newest: Product[];
    featured: Product | null;
    budgetPicks: Product[];
    unavailable: boolean;
}) {
    const router = useRouter();
    const [category, setCategory] = useState("Tất cả");
    const [budget, setBudget] = useState("500000");
    const [budgetError, setBudgetError] = useState("");
    const value = Number(budget.replace(/\D/g, ""));
    const visibleQuery =
        category === "Tất cả"
            ? null
            : new URLSearchParams({
                  limit: "24",
                  sort: "new",
                  category,
              }).toString();
    const { items: visible, failed: visibleFailed } = useProducts(
        newest,
        visibleQuery,
    );
    const shownNew = (category === "Tất cả" ? newest : visible).slice(0, 8);
    function submitBudget(event: FormEvent) {
        event.preventDefault();
        if (!value || value <= 0) {
            setBudgetError("Nhập ngân sách lớn hơn 0 để xem gợi ý.");
            return;
        }
        setBudgetError("");
        const params = new URLSearchParams({ budget: String(value) });
        router.push(`/browse?${params}`);
    }

    return (
        <div className="container page home-page">
            <section className="home-hero" aria-labelledby="hero-heading">
                <div className="home-banner">
                    <div className="home-banner-copy">
                        <p className="home-banner-label">
                            Sẵn sàng cho kỳ học mới
                        </p>
                        <h1 id="hero-heading">
                            Đồ bạn cần.
                            <br />
                            Giá bạn thích.
                        </h1>
                        <p>
                            Laptop, sách và phụ kiện
                            <br />
                            cho một kỳ học sẵn sàng.
                        </p>
                        <form
                            className="budget-form"
                            onSubmit={submitBudget}
                            noValidate
                        >
                            <div className="field">
                                <label htmlFor="budget-input">
                                    Ngân sách tối đa (đ)
                                </label>
                                <input
                                    id="budget-input"
                                    inputMode="numeric"
                                    value={budget}
                                    onChange={(event) => {
                                        setBudget(event.target.value);
                                        setBudgetError("");
                                    }}
                                    aria-invalid={
                                        budgetError ? "true" : undefined
                                    }
                                    aria-describedby={
                                        budgetError ? "budget-error" : undefined
                                    }
                                />
                                {budgetError && (
                                    <p
                                        className="error"
                                        id="budget-error"
                                        role="alert"
                                    >
                                        {budgetError}
                                    </p>
                                )}
                            </div>
                            <button className="button primary" type="submit">
                                Tìm đồ phù hợp
                            </button>
                            <div
                                className="budget-presets"
                                aria-label="Mức ngân sách gợi ý"
                            >
                                {[200000, 500000, 1000000].map((amount) => (
                                    <button
                                        key={amount}
                                        type="button"
                                        className="chip"
                                        aria-pressed={value === amount}
                                        onClick={() => {
                                            setBudget(String(amount));
                                            setBudgetError("");
                                        }}
                                    >
                                        Dưới{" "}
                                        {amount === 1000000
                                            ? "1 triệu"
                                            : `${amount / 1000}k`}
                                    </button>
                                ))}
                            </div>
                        </form>
                    </div>
                    <Link
                        className="home-banner-image"
                        href={
                            featured
                                ? productHref(featured)
                                : "/browse?category=Laptop"
                        }
                    >
                        <Image
                            src={featured?.image ?? "/figma/laptop.png"}
                            alt={featured ? "" : "Laptop học tập trên bàn"}
                            unoptimized={featured?.image.startsWith("/api/")}
                            width={600}
                            height={400}
                            priority
                        />
                        {featured && (
                            <span className="home-banner-price">
                                <small>Món đồ cho góc học tập</small>
                                <strong>{featured.name}</strong>
                                <b>{money(featured.price)}</b>
                            </span>
                        )}
                    </Link>
                </div>
            </section>
            <section
                aria-labelledby="new-heading"
                className="stack home-marketplace-section home-discovery"
            >
                <div className="section-heading">
                    <h2 id="new-heading">Mới đăng</h2>
                    <Link className="home-section-link" href="/browse?sort=new">
                        Xem tất cả <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                </div>
                <div className="home-filters">
                    <ToggleGroup
                        type="single"
                        value={category}
                        onValueChange={(value) => {
                            if (value) setCategory(value);
                        }}
                        aria-label="Lọc theo danh mục"
                        className="chip-row home-category-options"
                    >
                        {categories.map((name) => (
                            <ToggleGroupItem value={name} key={name}>
                                {name}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>

                    <Link href="/browse" className="chip">
                        <SlidersHorizontal size={15} aria-hidden="true" /> Bộ
                        lọc
                    </Link>
                </div>
                {unavailable && category === "Tất cả" ? (
                    <p className="small muted" role="alert">
                        Chưa tải được sản phẩm mới. Vui lòng thử lại sau.
                    </p>
                ) : visibleFailed ? (
                    <p className="small muted" role="alert">
                        Chưa tải được danh mục này. Vui lòng thử lại.
                    </p>
                ) : shownNew.length ? (
                    <div
                        className="home-new-grid"
                        key={category}
                        role="group"
                        aria-label="Sản phẩm mới đăng"
                    >
                        <ProductGrid items={shownNew} />
                    </div>
                ) : (
                    <p className="small muted">
                        Chưa có sản phẩm trong danh mục này.
                    </p>
                )}
                <p className="small muted home-footnote">
                    * Mức thanh toán mỗi tháng là ước tính từ giá sản phẩm, chưa
                    gồm phí (nếu có). Lịch thanh toán chi tiết được hiển thị khi
                    đặt hàng.
                </p>
            </section>
            <ProductShelf items={budgetPicks} />
            <HackathonStrip />
        </div>
    );
}
