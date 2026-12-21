/** Category names must match `categories.name` / ProductInput.category in the API. */
export const CATEGORIES = [
    "Laptop",
    "Điện thoại",
    "Phụ kiện",
    "Sách",
    "Đồ dùng",
    "Sở thích",
] as const;
export const CONDITIONS = ["Như mới", "Dùng tốt", "Cần sửa chữa"] as const;

/** Browse groups: one URL value may expand to several API categories. */
export const CATEGORY_GROUPS = [
    { label: "Tất cả danh mục", value: "Tất cả", values: [...CATEGORIES] },
    {
        label: "Đồ điện tử",
        value: "Điện tử",
        values: ["Laptop", "Điện thoại", "Phụ kiện"],
    },
    { label: "Sách & học tập", value: "Sách", values: ["Sách"] },
    { label: "Nhà cửa & nội thất", value: "Đồ dùng", values: ["Đồ dùng"] },
    { label: "Sở thích & giải trí", value: "Sở thích", values: ["Sở thích"] },
] as const;

export const PRICE_OPTIONS = [
    { value: "", label: "Tất cả mức giá" },
    { value: "100000", label: "Dưới 100.000₫" },
    { value: "500000", label: "Đến 500.000₫" },
    { value: "1000000", label: "Đến 1.000.000₫" },
];

export type BrowseSort = "new" | "price_asc" | "price_desc" | "relevance";
export type BrowseFilters = {
    q: string;
    category: string;
    budget: string;
    condition: string;
    location: string;
    sort: BrowseSort;
};

type Raw = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? "";

/** Validate untrusted URL params into a normalised filter set. */
export function parseBrowseFilters(raw: Raw): BrowseFilters {
    const q = first(raw.q).trim().slice(0, 100);
    const rawCategory = first(raw.category);
    const category = CATEGORY_GROUPS.some((g) => g.value === rawCategory)
        ? rawCategory
        : (CATEGORIES as readonly string[]).includes(rawCategory)
          ? rawCategory
          : "Tất cả";
    const budgetRaw = first(raw.budget);
    const budget =
        /^\d{1,10}$/.test(budgetRaw) && Number(budgetRaw) > 0 ? budgetRaw : "";
    const rawCondition = first(raw.condition);
    const condition = (CONDITIONS as readonly string[]).includes(rawCondition)
        ? rawCondition
        : "";
    const location = first(raw.location).trim().slice(0, 100);
    const rawSort = first(raw.sort);
    const sort: BrowseSort =
        rawSort === "price" || rawSort === "price_asc"
            ? "price_asc"
            : rawSort === "price_desc"
              ? "price_desc"
              : rawSort === "relevance" && q
                ? "relevance"
                : q && !rawSort
                  ? "relevance"
                  : "new";
    return { q, category, budget, condition, location, sort };
}

/** API query string (without cursor/limit) for a filter set. */
export function toApiParams(filters: BrowseFilters): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category !== "Tất cả") {
        const group = CATEGORY_GROUPS.find((g) => g.value === filters.category);
        params.set("category", (group?.values ?? [filters.category]).join(","));
    }
    if (filters.budget) params.set("maxPrice", filters.budget);
    if (filters.condition) params.set("condition", filters.condition);
    if (filters.location) params.set("location", filters.location);
    params.set("sort", filters.sort);
    return params;
}
