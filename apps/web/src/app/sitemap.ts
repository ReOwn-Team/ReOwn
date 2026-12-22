import type { MetadataRoute } from "next";
import { fetchProductPage } from "@/lib/products/server";
import { siteUrl } from "@/lib/seo/site-url";

const MAX_PAGES = 20; // 20 x 48 = 960 listings per sitemap build.

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const origin = siteUrl().origin;
    const entries: MetadataRoute.Sitemap = [
        { url: `${origin}/`, changeFrequency: "daily", priority: 1 },
        { url: `${origin}/browse`, changeFrequency: "hourly", priority: 0.8 },
        { url: `${origin}/help`, changeFrequency: "monthly", priority: 0.3 },
        { url: `${origin}/team`, changeFrequency: "yearly", priority: 0.2 },
    ];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({ limit: "48", sort: "new" });
        if (cursor) params.set("cursor", cursor);
        const data = await fetchProductPage(params, 3600);
        if (!data) break;
        for (const item of data.items)
            entries.push({
                url: `${origin}/products/${item.slug}`,
                ...(item.publishedAt
                    ? { lastModified: new Date(item.publishedAt) }
                    : {}),
                changeFrequency: "weekly",
                priority: 0.6,
            });
        cursor = data.nextCursor;
        if (!cursor) break;
    }
    return entries;
}
