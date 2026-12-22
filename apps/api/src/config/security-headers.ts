import type { NextFunction, Request, Response } from "express";

/**
 * Helmet-style response headers for a JSON API (no HTML is served, except the
 * dev-only /docs page, which is exempted from the strict CSP). Implemented
 * in-tree to avoid a new runtime dependency.
 */
export function securityHeaders(
    req: Request,
    res: Response,
    next: NextFunction,
): void {
    res.removeHeader("X-Powered-By");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-site");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader(
        "Strict-Transport-Security",
        "max-age=15552000; includeSubDomains",
    );
    if (!req.path.startsWith("/docs"))
        res.setHeader(
            "Content-Security-Policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        );
    next();
}

/** Swagger UI is for development only; production must opt in explicitly. */
export function docsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.API_DOCS_ENABLED === "true") return true;
    if (env.API_DOCS_ENABLED === "false") return false;
    return env.NODE_ENV !== "production";
}
