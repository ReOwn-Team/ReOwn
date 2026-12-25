import type { Metadata } from "next";
import { BrowseScreen } from "@/features/browse/browse-screen";
import { fetchProductPage } from "@/lib/products/server";
import { cardsToProducts } from "@/lib/products/public";
import { parseBrowseFilters, toApiParams } from "@/lib/products/taxonomy";
import "@/features/browse/browse.css";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({
    searchParams,
}: {
    searchParams: SearchParams;
}): Promise<Metadata> {
    const filters = parseBrowseFilters(await searchParams);
    const title = filters.q
        ? `Tìm “${filters.q}”`
        : filters.category !== "Tất cả"
          ? `${filters.category} đã qua sử dụng`
          : "Khám phá sản phẩm";
    return {
        title,
        alternates: { canonical: "/browse" },
        robots: filters.q ? { index: false, follow: true } : undefined,
    };
}

export default async function BrowsePage({
    searchParams,
}: {
    searchParams: SearchParams;
}) {
    const raw = await searchParams;
    const filters = parseBrowseFilters(raw);
    const params = toApiParams(filters);
    // The unfiltered list is shared by everyone and stays cached.
    const filtered =
        params.toString() !== toApiParams(parseBrowseFilters({})).toString();
    const first = await fetchProductPage(
        new URLSearchParams(params),
        30,
        filtered,
    );
    return (
        <BrowseScreen
            filters={filters}
            query={params.toString()}
            viewedOnly={
                (Array.isArray(raw.viewed) ? raw.viewed[0] : raw.viewed) === "1"
            }
            unavailable={first === null}
            initialItems={cardsToProducts(first?.items ?? [])}
            initialCursor={first?.nextCursor ?? null}
        />
    );
}
