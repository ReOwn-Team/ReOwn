import { describe, expect, it } from "@jest/globals";
import type { NextFunction, Request, Response } from "express";
import { docsEnabled, securityHeaders } from "../../../src/config/security-headers";

function run(path: string) {
    const headers: Record<string, string> = {};
    const res = {
        removeHeader: () => undefined,
        setHeader: (k: string, v: string) => void (headers[k] = v),
    } as unknown as Response;
    let called = false;
    securityHeaders({ path } as Request, res, (() => (called = true)) as NextFunction);
    return { headers, called };
}

describe("securityHeaders", () => {
    it("sets hardening headers and continues", () => {
        const { headers, called } = run("/api/v1/products");
        expect(called).toBe(true);
        expect(headers["X-Content-Type-Options"]).toBe("nosniff");
        expect(headers["X-Frame-Options"]).toBe("DENY");
        expect(headers["Strict-Transport-Security"]).toContain("max-age");
        expect(headers["Content-Security-Policy"]).toContain("default-src 'none'");
    });
    it("does not apply the strict CSP to the dev docs page", () => {
        expect(run("/docs").headers["Content-Security-Policy"]).toBeUndefined();
    });
});

describe("docsEnabled", () => {
    it("is on in development/test and off in production", () => {
        expect(docsEnabled({ NODE_ENV: "development" })).toBe(true);
        expect(docsEnabled({ NODE_ENV: "test" })).toBe(true);
        expect(docsEnabled({ NODE_ENV: "production" })).toBe(false);
    });
    it("honours an explicit opt-in or opt-out", () => {
        expect(docsEnabled({ NODE_ENV: "production", API_DOCS_ENABLED: "true" })).toBe(true);
        expect(docsEnabled({ NODE_ENV: "development", API_DOCS_ENABLED: "false" })).toBe(false);
    });
});
