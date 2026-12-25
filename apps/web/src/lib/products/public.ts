import type { components } from "@reown/api-contract";
import type { Product } from "@/mocks/data";
import { renderNow, timeAgo } from "./format";

export type ProductCardData = components["schemas"]["ProductCard"];
export type ProductDetailData = components["schemas"]["ProductDetail"];
export type ProductPageData = components["schemas"]["ProductPage"];
export type SellerProfileData = components["schemas"]["SellerProfile"];

const NO_PHOTO = "/icon.svg";

/** Card/list item from the public API -> the view model the product UI renders. */
export function cardToProduct(card: ProductCardData, now?: number): Product {
    return {
        live: true,
        id: card.id,
        slug: card.slug,
        sellerId: card.seller.id,
        name: card.title,
        price: card.price,
        image: card.images[0]?.url ?? NO_PHOTO,
        images: card.images.map((image) => image.url),
        imageCount: card.imageCount,
        category: card.category,
        condition: card.condition,
        seller: card.seller.displayName,
        rating: "Chưa có đánh giá",
        posted: timeAgo(card.publishedAt, now),
        description: "",
        defects: "",
        location: card.location,
        deliveryModes: card.fulfillmentMethods,
    };
}

export function detailToProduct(detail: ProductDetailData): Product {
    const rated = detail.seller.ratingCount > 0 && detail.seller.ratingAverage;
    return {
        live: true,
        id: detail.id,
        slug: detail.slug,
        sellerId: detail.seller.id,
        sellerSince: detail.seller.memberSince,
        name: detail.title,
        price: detail.price,
        image: detail.images[0]?.url ?? NO_PHOTO,
        images: detail.images.map((image) => image.url),
        imageCount: detail.images.length,
        category: detail.category,
        condition: detail.condition,
        seller: detail.seller.displayName,
        rating: rated
            ? `${String(detail.seller.ratingAverage).replace(".", ",")} (${detail.seller.ratingCount})`
            : "Chưa có đánh giá",
        posted: timeAgo(detail.publishedAt),
        description: detail.description,
        defects: detail.knownDefects,
        location: detail.location,
        sold: detail.status === "sold",
        deliveryModes: detail.fulfillmentMethods,
    };
}

/** "tháng 3/2026" style label for "Thành viên từ". */
export function memberSinceLabel(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return `tháng ${date.getUTCMonth() + 1}/${date.getUTCFullYear()}`;
}

export const productHref = (product: { id: string; slug?: string }) =>
    `/products/${product.slug ?? product.id}`;

/** Map a page of cards; "x phút trước" labels are computed once, server-side. */
export function cardsToProducts(cards: ProductCardData[]): Product[] {
    const now = renderNow();
    return cards.map((card) => cardToProduct(card, now));
}
