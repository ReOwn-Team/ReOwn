import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SellerProfileScreen } from "@/features/sellers/seller-profile-screen";
import { fetchProductPage, fetchSellerProfile } from "@/lib/products/server";
import { cardsToProducts } from "@/lib/products/public";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Params = Promise<{ id: string }>;

export async function generateMetadata({
    params,
}: {
    params: Params;
}): Promise<Metadata> {
    const { id } = await params;
    const profile = uuid.test(id) ? await fetchSellerProfile(id) : null;
    return {
        title:
            profile && profile !== "missing"
                ? `Người bán ${profile.displayName}`
                : "Người bán",
        alternates: { canonical: `/sellers/${id}` },
    };
}

export default async function SellerPage({ params }: { params: Params }) {
    const { id } = await params;
    if (!uuid.test(id)) notFound();
    const profile = await fetchSellerProfile(id);
    if (profile === "missing") notFound();
    const query = new URLSearchParams({ sellerId: id, sort: "new" });
    const first = profile
        ? await fetchProductPage(new URLSearchParams(query), 30)
        : null;
    return (
        <SellerProfileScreen
            profile={profile}
            query={query.toString()}
            initialItems={cardsToProducts(first?.items ?? [])}
            initialCursor={first?.nextCursor ?? null}
        />
    );
}
