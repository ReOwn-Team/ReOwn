import type { Metadata } from "next";
import { HomeScreen } from "@/features/home/home-screen";
import { fetchProductPage } from "@/lib/products/server";
import { cardsToProducts } from "@/lib/products/public";
import "@/features/home/home.css";

export const metadata: Metadata = {
    alternates: { canonical: "/" },
};

export default async function Home() {
    const [newest, featured, budget] = await Promise.all([
        fetchProductPage(new URLSearchParams({ limit: "24", sort: "new" })),
        fetchProductPage(
            new URLSearchParams({ limit: "1", sort: "new", category: "Laptop" }),
        ),
        fetchProductPage(
            new URLSearchParams({
                limit: "6",
                sort: "price_asc",
                maxPrice: "500000",
            }),
        ),
    ]);
    const map = (page: typeof newest) => cardsToProducts(page?.items ?? []);
    return (
        <HomeScreen
            unavailable={newest === null}
            newest={map(newest)}
            featured={map(featured)[0] ?? null}
            budgetPicks={map(budget)}
        />
    );
}
