import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo/site-url";

export default function robots(): MetadataRoute.Robots {
    const origin = siteUrl().origin;
    return {
        rules: [
            {
                userAgent: "*",
                allow: "/",
                disallow: [
                    "/api/",
                    "/admin",
                    "/account",
                    "/checkout",
                    "/orders",
                    "/saved",
                    "/sell",
                    "/messages",
                    "/listings",
                    "/sales",
                ],
            },
        ],
        sitemap: `${origin}/sitemap.xml`,
        host: origin,
    };
}
