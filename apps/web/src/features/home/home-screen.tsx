"use client";

import {
    ToggleGroup,
    ToggleGroupItem,
} from "@/components/primitives/toggle-group";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, SlidersHorizontal } from "lucide-react";
import { categories, money } from "@/mocks/data";
import { useMock } from "@/mocks/store";
import { FigmaIcon, type FigmaIconName } from "@/components/icons/figma-icon";
import { HackathonStrip } from "./components/hackathon-strip";
import { ProductShelf } from "./components/product-shelf";
import { NewProductsTrack } from "./components/new-products-track";

const categoryLinks: {
    label: string;
    category: string;
    icon: FigmaIconName;
}[] = [
    { label: "Laptop", category: "Laptop", icon: "laptop" },
    { label: "Điện thoại", category: "Điện thoại", icon: "phone" },
    { label: "Phụ kiện", category: "Phụ kiện", icon: "headphones" },
    { label: "Sách & giáo trình", category: "Sách", icon: "books" },
    { label: "Đồ dùng phòng trọ", category: "Đồ dùng", icon: "home" },
    { label: "Sở thích & giải trí", category: "Sở thích", icon: "camera" },
];
const collections = [
    {
        title: "Vừa chuyển trọ",
        description: "Những món cần cho chỗ ở mới.",
        category: "Đồ dùng",
        image: "/figma/chair.png",
    },
    {
        title: "Cho kỳ học mới",
        description: "Sách, laptop và phụ kiện học tập.",
        category: "Sách",
        image: "/figma/books.png",
    },
    {
        title: "Bắt đầu một sở thích",
        description: "Thử điều mới, từ những món đã qua sử dụng.",
        category: "Sở thích",
        image: "/figma/camera.png",
    },
];

export function HomeScreen() {
    const router = useRouter();
    const { catalog } = useMock();
    const products = catalog.filter((item) => !item.sold);
    const featured = products.find((item) => item.category === "Laptop") ?? products[0];
    const budgetPicks = products
        .filter((item) => item.price <= 500000)
        .sort((a, b) => a.price - b.price)
        .slice(0, 6);
    const [category, setCategory] = useState("Tất cả");
    const [budget, setBudget] = useState("500000");
    const [need, setNeed] = useState("Tất cả");
    const [budgetError, setBudgetError] = useState("");
    const value = Number(budget.replace(/\D/g, ""));
    const visible =
        category === "Tất cả"
            ? products
            : products.filter((p) => p.category === category);
    const suggestions = products
        .filter(
            (p) =>
                p.price <= value && (need === "Tất cả" || p.category === need),
        )
        .slice(0, 3);

    function submitBudget(event: FormEvent) {
        event.preventDefault();
        if (!value || value <= 0) {
            setBudgetError("Nhập ngân sách lớn hơn 0 để xem gợi ý.");
            return;
        }
        setBudgetError("");
        const params = new URLSearchParams({ budget: String(value) });
        if (need !== "Tất cả") params.set("category", need);
        router.push(`/browse?${params}`);
    }

    return (
        <div className="container page home-page">
            <section className="home-hero" aria-labelledby="hero-heading">
                <div className="home-banner">
                    <div className="home-banner-copy">
                        <h1 id="hero-heading">
                            Đồ bạn cần.<br />Giá bạn thích.
                        </h1>
                        <p>Chợ đồ cũ dành cho sinh viên</p>
                        <Link href="/browse">Xem tất cả tin <ArrowRight size={18} aria-hidden="true" /></Link>
                    </div>
                    <Link className="home-banner-image" href={featured ? `/products/${featured.id}` : "/browse?category=Laptop"}>
                        <Image
                            src={featured?.image || "/figma/laptop.png"}
                            alt={featured ? "" : "Laptop học tập"}
                            unoptimized={featured?.live}
                            width={600}
                            height={400}
                            priority
                        />
                        {featured && (
                            <span className="home-banner-price">
                                <strong>{featured.name}</strong>
                                <b>{money(featured.price)}</b>
                                <ArrowUpRight size={20} aria-hidden="true" />
                            </span>
                        )}
                    </Link>
                </div>
                <nav
                    className="home-categories"
                    aria-label="Danh mục nổi bật"
                >
                    <ul className="home-category-links">
                        {categoryLinks.map(
                            ({ label, category: value, icon }) => (
                                <li key={value}>
                                    <Link
                                        href={`/browse?category=${encodeURIComponent(value)}`}
                                    >
                                        <span className="home-category-icon">
                                            <FigmaIcon name={icon} dark />
                                        </span>
                                        <span className="home-category-label">
                                            {label}
                                        </span>
                                        <span className="home-category-short-label">
                                            {(
                                                {
                                                    Sách: "Sách",
                                                    "Đồ dùng": "Phòng trọ",
                                                    "Sở thích": "Giải trí",
                                                } as Record<string, string>
                                            )[value] ?? label}
                                        </span>
                                    </Link>
                                </li>
                            ),
                        )}
                    </ul>
                </nav>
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
                {visible.length ? (
                    <NewProductsTrack key={category} items={visible} />
                ) : (
                    <p role="status">Chưa có sản phẩm trong danh mục này.</p>
                )}
                <p className="small muted home-footnote">
                    * Mức thanh toán mỗi tháng là ước tính từ giá sản phẩm, chưa
                    gồm phí (nếu có). Lịch thanh toán chi tiết được hiển thị khi
                    đặt hàng.
                </p>
            </section>
            <section className="home-budget" aria-labelledby="budget-heading">
                <div className="home-budget-top">
                    <div>
                        <h2 id="budget-heading">Bạn muốn chi bao nhiêu?</h2>
                        <p className="small muted">Nhập số tiền hoặc chọn nhanh một mức bên dưới.</p>
                    </div>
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
                                aria-invalid={budgetError ? "true" : undefined}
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
                        <div className="field">
                            <label htmlFor="budget-need">
                                Bạn đang cần gì?
                            </label>
                            <select
                                id="budget-need"
                                value={need}
                                onChange={(event) =>
                                    setNeed(event.target.value)
                                }
                            >
                                <option value="Tất cả">Tất cả nhu cầu</option>
                                {categories.slice(1).map((item) => (
                                    <option key={item}>{item}</option>
                                ))}
                            </select>
                        </div>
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
                                    Đến{" "}
                                    {amount === 1000000
                                        ? "1 triệu"
                                        : `${amount / 1000}k`}
                                </button>
                            ))}
                        </div>
                        <button className="button primary" type="submit">
                            Tìm đồ phù hợp
                        </button>
                    </form>
                </div>
                <div className="section-heading">
                    <h3>Gợi ý đến {money(value || 0)}</h3>
                </div>
                {suggestions.length ? (
                    <div className="budget-results">
                        {suggestions.map((product) => (
                            <Link
                                className="budget-result"
                                key={product.id}
                                href={`/products/${product.id}`}
                            >
                                <Image
                                    src={product.image}
                                    unoptimized={product.live}
                                    alt=""
                                    width={100}
                                    height={120}
                                />
                                <span>
                                    <strong>{product.name}</strong>
                                    <b>{money(product.price)}</b>
                                    <small>{product.condition}</small>
                                </span>
                                <ArrowUpRight size={18} aria-hidden="true" />
                            </Link>
                        ))}
                    </div>
                ) : (
                    <p className="small muted">
                        Chưa có sản phẩm phù hợp. Hãy thử tăng ngân sách hoặc
                        đổi nhu cầu.
                    </p>
                )}
            </section>
            <section aria-labelledby="collections-heading" className="stack">
                <div className="section-heading">
                    <h2 id="collections-heading">Gợi ý theo nhu cầu</h2>
                    <Link className="home-section-link" href="/browse?category=Laptop">
                        Xem laptop <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>
                <div className="collection-grid">
                    {collections.map((item) => (
                        <Link
                            key={item.title}
                            className="collection-card"
                            href={`/browse?category=${encodeURIComponent(item.category)}`}
                        >
                            <Image
                                src={item.image}
                                alt=""
                                width={600}
                                height={400}
                            />
                            <span className="collection-copy">
                                <span>
                                    <strong>{item.title}</strong>
                                    <small>{item.description}</small>
                                </span>
                                <ArrowRight size={18} aria-hidden="true" />
                            </span>
                        </Link>
                    ))}
                </div>
            </section>
            <ProductShelf items={budgetPicks} />
            <HackathonStrip />
        </div>
    );
}
