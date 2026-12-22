"use client";
import { Button } from "@/components/primitives/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/primitives/toggle-group";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, SearchX, SlidersHorizontal, X } from "lucide-react";
import { money } from "@/lib/products/format";
import {
  CATEGORY_GROUPS,
  CONDITIONS,
  PRICE_OPTIONS,
  type BrowseFilters,
} from "@/lib/products/taxonomy";
import { getProduct, realProductId } from "@/lib/products/client";
import { ProductGrid } from "@/features/products/components/product-card";
import { InfiniteProductGrid } from "@/features/products/components/infinite-product-grid";
import { SaveSearchButton } from "@/features/saved/components/save-search-button";
import "@/features/saved/components/saved-searches.css";
import { FilterDrawer } from "./filter-drawer";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useMock } from "@/mocks/store";
import type { Product } from "@/mocks/data";

const sorts = [
  { value: "new", label: "Mới nhất" },
  { value: "price_asc", label: "Giá tăng dần" },
  { value: "price_desc", label: "Giá giảm dần" },
] as const;

export function BrowseScreen({
  filters,
  query,
  viewedOnly,
  unavailable,
  initialItems,
  initialCursor,
}: {
  filters: BrowseFilters;
  query: string;
  viewedOnly: boolean;
  unavailable: boolean;
  initialItems: Product[];
  initialCursor: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // The screen stays mounted across filter changes (so the mobile filter
  // drawer stays open); per-query state is keyed by the query instead.
  const [reported, setReported] = useState<{
    query: string;
    total: number;
    done: boolean;
  } | null>(null);
  const count =
    reported?.query === query
      ? reported
      : { total: initialItems.length, done: initialCursor === null };
  const [location, setLocation] = useState(filters.location);
  const [locationFilter, setLocationFilter] = useState(filters.location);
  if (locationFilter !== filters.location) {
    setLocationFilter(filters.location);
    setLocation(filters.location);
  }
  const { q: search, category, budget, condition, sort } = filters;
  const onCount = useCallback(
    (total: number, done: boolean) => setReported({ query, total, done }),
    [query],
  );

  function update(key: string, value: string) {
    const next = new URLSearchParams();
    const current: Record<string, string> = {
      q: filters.q,
      category: filters.category,
      budget: filters.budget,
      condition: filters.condition,
      location: filters.location,
      sort: filters.sort,
    };
    current[key] = value;
    if (key === "q" && !value && current.sort === "relevance")
      current.sort = "new";
    for (const [name, v] of Object.entries(current)) {
      if (!v || v === "Tất cả") continue;
      if (name === "sort" && v === (current.q ? "relevance" : "new")) continue;
      next.set(name, v);
    }
    if (viewedOnly) next.set("viewed", "1");
    router.replace(`/browse${next.size ? `?${next}` : ""}`, { scroll: false });
  }
  const clear = () => router.replace("/browse", { scroll: false });
  function submitLocation(event: FormEvent) {
    event.preventDefault();
    update("location", location.trim());
  }
  const filterCount =
    (category !== "Tất cả" ? 1 : 0) +
    (budget ? 1 : 0) +
    (condition ? 1 : 0) +
    (filters.location ? 1 : 0);
  const selectedGroup =
    category === "Tất cả"
      ? "Tất cả"
      : (CATEGORY_GROUPS.find((g) => g.value === category)?.value ??
        CATEGORY_GROUPS.find(
          (g) =>
            g.value !== "Tất cả" &&
            (g.values as readonly string[]).includes(category),
        )?.value);

  const filterContent = (
    <>
      <div className="browse-filter-group" role="group" aria-label="Danh mục">
        <h3>Danh mục</h3>
        <ToggleGroup
          type="single"
          orientation="vertical"
          value={selectedGroup ?? "Tất cả"}
          onValueChange={(value) => {
            if (value) update("category", value);
          }}
          aria-label="Danh mục"
          className="browse-filter-options"
        >
          {CATEGORY_GROUPS.map((group) => (
            <ToggleGroupItem
              value={group.value}
              key={group.value}
              variant="outline"
            >
              {group.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="browse-filter-group" role="group" aria-label="Khoảng giá">
        <h3>Khoảng giá</h3>
        <ToggleGroup
          type="single"
          orientation="vertical"
          value={budget || "all"}
          onValueChange={(value) => {
            if (value) update("budget", value === "all" ? "" : value);
          }}
          aria-label="Khoảng giá"
          className="browse-filter-options"
        >
          {PRICE_OPTIONS.map((b) => (
            <ToggleGroupItem
              value={b.value || "all"}
              key={b.value}
              variant="outline"
            >
              {b.label}
            </ToggleGroupItem>
          ))}
          {budget && !PRICE_OPTIONS.some((b) => b.value === budget) && (
            <ToggleGroupItem value={budget} variant="outline">
              Tối đa {money(Number(budget))}
            </ToggleGroupItem>
          )}
        </ToggleGroup>
      </div>
      <div
        className="browse-filter-group"
        role="group"
        aria-label="Tình trạng"
      >
        <h3>Tình trạng</h3>
        <ToggleGroup
          type="single"
          orientation="vertical"
          value={condition || "all"}
          onValueChange={(value) => {
            if (value) update("condition", value === "all" ? "" : value);
          }}
          aria-label="Tình trạng"
          className="browse-filter-options"
        >
          <ToggleGroupItem value="all" variant="outline">
            Mọi tình trạng
          </ToggleGroupItem>
          {CONDITIONS.map((item) => (
            <ToggleGroupItem value={item} key={item} variant="outline">
              {item}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <form className="browse-filter-group" onSubmit={submitLocation}>
        <h3>
          <label htmlFor="browse-location">Khu vực</label>
        </h3>
        <input
          id="browse-location"
          type="search"
          value={location}
          maxLength={100}
          placeholder="Quận, thành phố…"
          onChange={(event) => setLocation(event.target.value)}
        />
        <button type="submit" className="browse-filter-button">
          Áp dụng khu vực
        </button>
      </form>
      <SaveSearchButton filters={filters} />
    </>
  );

  return (
    <div className="container page browse-page">
      <nav className="small muted" aria-label="Đường dẫn">
        <Link href="/">Trang chủ</Link> / Khám phá
      </nav>
      <div>
        <h1>{viewedOnly ? "Đã xem gần đây" : "Tìm món đồ hợp với bạn."}</h1>
        <p className="muted">
          Đồ dùng còn tốt, mức giá dễ chịu. Khám phá những món đồ đang chờ chủ
          mới.
        </p>
      </div>
      {!viewedOnly && (
        <div className="browse-toolbar">
          <div
            className="browse-quick"
            role="group"
            aria-label="Lọc nhanh danh mục"
          >
            {CATEGORY_GROUPS.map((group) => (
              <button
                type="button"
                key={group.value}
                className="browse-chip"
                aria-pressed={selectedGroup === group.value}
                onClick={() =>
                  update(
                    "category",
                    selectedGroup === group.value ? "" : group.value,
                  )
                }
              >
                {group.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="button secondary mobile-filter-trigger"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            Bộ lọc{filterCount > 0 && ` · ${filterCount}`}
          </button>
        </div>
      )}
      <div className="browse-layout">
        <section className="browse-results" aria-label="Kết quả sản phẩm">
          {viewedOnly ? (
            <RecentlyViewed />
          ) : (
            <>
              <div className="browse-result-header">
                <h2 aria-live="polite">
                  {count.total}
                  {count.done ? "" : "+"} sản phẩm
                </h2>
                <div className="browse-sort">
                  <label htmlFor="browse-sort">Sắp xếp</label>
                  <span className="browse-select">
                    <select
                      id="browse-sort"
                      value={sort}
                      onChange={(event) => update("sort", event.target.value)}
                    >
                      {search && <option value="relevance">Liên quan</option>}
                      {sorts.map((item) => (
                        <option value={item.value} key={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </span>
                </div>
              </div>
              <div className="active-filters">
                {search && (
                  <button
                    className="browse-query"
                    onClick={() => update("q", "")}
                    aria-label={`Bỏ từ khóa ${search}`}
                  >
                    Tìm “{search}”<X size={14} />
                  </button>
                )}
                {category !== "Tất cả" && (
                  <button
                    className="browse-query"
                    onClick={() => update("category", "")}
                    aria-label="Bỏ lọc danh mục"
                  >
                    {category}
                    <X size={14} />
                  </button>
                )}
                {budget && (
                  <button
                    className="browse-query"
                    onClick={() => update("budget", "")}
                    aria-label="Bỏ lọc ngân sách"
                  >
                    Tối đa {money(Number(budget))}
                    <X size={14} />
                  </button>
                )}
                {condition && (
                  <button
                    className="browse-query"
                    onClick={() => update("condition", "")}
                    aria-label="Bỏ lọc tình trạng"
                  >
                    {condition}
                    <X size={14} />
                  </button>
                )}
                {filters.location && (
                  <button
                    className="browse-query"
                    onClick={() => {
                      setLocation("");
                      update("location", "");
                    }}
                    aria-label="Bỏ lọc khu vực"
                  >
                    {filters.location}
                    <X size={14} />
                  </button>
                )}
                {(search || filterCount > 0) && (
                  <button
                    type="button"
                    className="browse-clear-all"
                    onClick={() => {
                      setLocation("");
                      clear();
                    }}
                  >
                    Xóa tất cả
                  </button>
                )}
              </div>
              {unavailable ? (
                <div className="empty-state" role="alert">
                  <SearchX size={36} aria-hidden="true" />
                  <h2>Chưa tải được danh sách</h2>
                  <p>Máy chủ đang bận. Vui lòng thử lại sau ít phút.</p>
                  <button
                    className="button secondary"
                    onClick={() => router.refresh()}
                  >
                    Thử lại
                  </button>
                </div>
              ) : initialItems.length ? (
                <InfiniteProductGrid
                  // A new filter set remounts the list and its scroll state.
                  key={query}
                  initialItems={initialItems}
                  initialCursor={initialCursor}
                  query={query}
                  onCount={onCount}
                />
              ) : (
                <div className="empty-state">
                  <SearchX size={36} aria-hidden="true" />
                  <h2>Không tìm thấy sản phẩm phù hợp</h2>
                  <p>
                    Thử nới rộng ngân sách, đổi danh mục hoặc tìm từ khóa khác.
                  </p>
                  <button className="button secondary" onClick={clear}>
                    Xóa bộ lọc
                  </button>
                </div>
              )}
              <p className="small muted">
                * Mức thanh toán mỗi tháng là ước tính, chưa gồm phí (nếu có).
                Xem lịch thanh toán khi đặt hàng.
              </p>
              {count.done && count.total > 0 && (
                <p className="small muted">
                  Bạn đã xem hết {count.total} sản phẩm phù hợp.
                </p>
              )}
            </>
          )}
        </section>
      </div>
      {open && (
        <FilterDrawer
          title="Bộ lọc sản phẩm"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button
                type="button"
                className="browse-filter-button"
                onClick={clear}
              >
                Xóa bộ lọc
              </button>
              <Button onClick={() => setOpen(false)}>
                Xem {count.total}
                {count.done ? "" : "+"} kết quả
              </Button>
            </>
          }
        >
          {filterContent}
        </FilterDrawer>
      )}
    </div>
  );
}

/** Recently viewed ids live on this device; resolve them through the public API. */
function RecentlyViewed() {
  const { viewed, ready } = useMock();
  const key = viewed.filter(realProductId).slice(0, 12).join(",");
  const [loaded, setLoaded] = useState<{ key: string; items: Product[] } | null>(
    null,
  );
  useEffect(() => {
    if (!key) return;
    let active = true;
    Promise.all(
      key.split(",").map((id) => getProduct(id).catch(() => null)),
    ).then((found) => {
      if (active)
        setLoaded({
          key,
          items: found.filter(
            (item): item is NonNullable<typeof item> =>
              !!item && !item.sold && item.status === "Đang hiển thị",
          ),
        });
    });
    return () => {
      active = false;
    };
  }, [key]);
  const items = key ? (loaded?.key === key ? loaded.items : null) : [];
  if (!ready || items === null) return <LoadingScreen />;
  if (!items.length)
    return (
      <div className="empty-state">
        <SearchX size={36} aria-hidden="true" />
        <h2>Bạn chưa xem sản phẩm nào</h2>
        <p>Các sản phẩm bạn mở gần đây sẽ xuất hiện tại đây.</p>
      </div>
    );
  return <ProductGrid items={items} />;
}
