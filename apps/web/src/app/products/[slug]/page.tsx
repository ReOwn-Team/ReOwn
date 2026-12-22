import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
    fetchProductBySlug,
    fetchProductPage,
    fetchSimilar,
    fetchSlugForId,
} from "@/lib/products/server";
import { cardsToProducts, detailToProduct } from "@/lib/products/public";
import { ProductRoute, ProductScreen } from "@/features/products/product-screen";
import { EmptyState } from "@/components/ui/empty-state";
import { siteUrl } from "@/lib/seo/site-url";
import "@/features/products/product.css";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Params = Promise<{ slug: string }>;

export async function generateMetadata({
    params,
}: {
    params: Params;
}): Promise<Metadata> {
    const { slug } = await params;
    if (uuid.test(slug)) return { title: "Sản phẩm", robots: { index: false } };
    const result = await fetchProductBySlug(slug);
    if (result.kind !== "found") return { title: "Sản phẩm" };
    const { product } = result;
    const description = product.description.replace(/\s+/g, " ").slice(0, 160);
    const image = product.images[0]?.url;
    return {
        title: product.title,
        description,
        alternates: { canonical: `/products/${product.slug}` },
        twitter: {
            card: image ? "summary_large_image" : "summary",
            title: product.title,
            description,
            ...(image ? { images: [image] } : {}),
        },
        openGraph: {
            type: "website",
            siteName: "ReOwn",
            locale: "vi_VN",
            title: product.title,
            description,
            url: `/products/${product.slug}`,
            ...(image ? { images: [{ url: image }] } : {}),
        },
    };
}

export default async function ProductPage({ params }: { params: Params }) {
    const { slug } = await params;
    if (uuid.test(slug)) {
        // Legacy id links: public listings move to their slug; the owner's
        // not-yet-public listing is still previewed by id.
        const publicSlug = await fetchSlugForId(slug);
        if (publicSlug) permanentRedirect(`/products/${publicSlug}`);
        return <ProductRoute id={slug} />;
    }
    const result = await fetchProductBySlug(slug);
    if (result.kind === "redirect")
        permanentRedirect(`/products/${result.slug}`);
    if (result.kind === "missing") notFound();
    if (result.kind === "error")
        return (
            <div className="container page">
                <EmptyState title="Chưa tải được sản phẩm">
                    Máy chủ đang bận. Vui lòng thử lại sau ít phút.
                </EmptyState>
            </div>
        );
    const { product } = result;
    const similar = await fetchSimilar(product.id, 4);
    // Fall back to the newest in the category when nothing is price-comparable.
    const related =
        similar.length > 0
            ? { items: similar }
            : await fetchProductPage(
                  new URLSearchParams({
                      limit: "5",
                      sort: "new",
                      category: product.category,
                  }),
                  60,
              );
    const view = detailToProduct(product);
    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.title,
        description: product.description.slice(0, 500),
        category: product.category,
        url: `${siteUrl().origin}/products/${product.slug}`,
        brand: { "@type": "Organization", name: "ReOwn" },
        ...(product.images.length
            ? { image: product.images.map((image) => image.url) }
            : {}),
        offers: {
            "@type": "Offer",
            price: product.price,
            priceCurrency: "VND",
            url: `${siteUrl().origin}/products/${product.slug}`,
            seller: { "@type": "Person", name: product.seller.displayName },
            itemCondition:
                product.condition === "Như mới"
                    ? "https://schema.org/UsedCondition"
                    : product.condition === "Cần sửa chữa"
                      ? "https://schema.org/DamagedCondition"
                      : "https://schema.org/UsedCondition",
            availability:
                product.status === "sold"
                    ? "https://schema.org/SoldOut"
                    : "https://schema.org/InStock",
        },
    };
    return (
        <>
            <script
                type="application/ld+json"
                // JSON.stringify output with "<" escaped cannot close the tag.
                dangerouslySetInnerHTML={{
                    __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
                }}
            />
            <ProductScreen
                key={product.id}
                product={view}
                listingCount={product.seller.activeListings}
                related={cardsToProducts(
                    (related?.items ?? [])
                        .filter((card) => card.id !== product.id)
                        .slice(0, 4),
                )}
            />
        </>
    );
}
