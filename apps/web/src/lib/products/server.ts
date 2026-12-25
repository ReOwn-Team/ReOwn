import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { clientIdentityHeaders } from "../auth/server/client-identity";
import {
    type ProductDetailData,
    type ProductPageData,
    type SellerProfileData,
} from "./public";

const base = () =>
    `${process.env.API_INTERNAL_URL ?? "http://localhost:3000"}/api/v1/products`;

async function get(path: string, init: RequestInit & { next?: unknown } = {}) {
    return fetch(`${base()}${path}`, {
        signal: AbortSignal.timeout(8000),
        ...init,
    } as RequestInit);
}

// Lets the API count uncached server reads per visitor. Cached reads must not
// carry it: the signature changes every second and would defeat the cache.
const visitorHeaders = async () =>
    clientIdentityHeaders({ headers: await headers() });

/** First page (or any page) of the public catalogue; null when the API is down. */
export async function fetchProductPage(
    params: URLSearchParams,
    revalidate = 30,
    perVisitor = false,
): Promise<ProductPageData | null> {
    const signed = perVisitor ? await visitorHeaders() : {};
    try {
        const response = await get(
            `?${params}`,
            Object.keys(signed).length
                ? { cache: "no-store", headers: signed }
                : { next: { revalidate } },
        );
        return response.ok ? ((await response.json()) as ProductPageData) : null;
    } catch {
        return null;
    }
}

/** Similar listings (same category, comparable price); empty when unavailable. */
export async function fetchSimilar(id: string, limit = 4) {
    try {
        const response = await get(`/${id}/similar?limit=${limit}`, {
            next: { revalidate: 60 },
        });
        if (!response.ok) return [];
        const body = (await response.json()) as ProductPageData;
        return body.items ?? [];
    } catch {
        return [];
    }
}

export type SlugResult =
    | { kind: "found"; product: ProductDetailData }
    | { kind: "redirect"; slug: string }
    | { kind: "missing" }
    | { kind: "error" };

/** Deduplicated per request so generateMetadata and the page count one view. */
export const fetchProductBySlug = cache(
    async (slug: string): Promise<SlugResult> => {
        // Outside the try: Next signals dynamic rendering by throwing.
        const signed = await visitorHeaders();
        try {
            const response = await get(`/slug/${encodeURIComponent(slug)}`, {
                headers: signed,
                cache: "no-store",
                redirect: "manual",
            });
            if (response.status === 301) {
                const body = (await response.json()) as { slug?: string };
                return body.slug
                    ? { kind: "redirect", slug: body.slug }
                    : { kind: "error" };
            }
            if (response.status === 404 || response.status === 400)
                return { kind: "missing" };
            if (!response.ok) return { kind: "error" };
            return {
                kind: "found",
                product: (await response.json()) as ProductDetailData,
            };
        } catch {
            return { kind: "error" };
        }
    },
);

/** Old UUID links: resolve the public slug (null when not public). */
export const fetchSlugForId = cache(async (id: string) => {
    try {
        const response = await get(`/${id}`, { next: { revalidate: 60 } });
        if (!response.ok) return null;
        return ((await response.json()) as { slug?: string }).slug ?? null;
    } catch {
        return null;
    }
});

export const fetchSellerProfile = cache(
    async (id: string): Promise<SellerProfileData | "missing" | null> => {
        try {
            const response = await get(`/sellers/${id}`, {
                next: { revalidate: 60 },
            });
            if (response.status === 404) return "missing";
            return response.ok
                ? ((await response.json()) as SellerProfileData)
                : null;
        } catch {
            return null;
        }
    },
);
