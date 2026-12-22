/** Public origin used in absolute SEO URLs (sitemap, canonical, Open Graph). */
export function siteUrl(): URL {
    const raw =
        process.env.SITE_URL ??
        process.env.WEB_ORIGIN ??
        "http://localhost:3001";
    try {
        return new URL(raw);
    } catch {
        return new URL("http://localhost:3001");
    }
}
