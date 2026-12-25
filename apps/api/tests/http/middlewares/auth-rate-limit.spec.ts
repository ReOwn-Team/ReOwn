import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
    createAuthIdentifierRateLimit,
    createAuthRateLimit,
    setAuthRateLimitStoreFactory,
} from "../../../src/middlewares/auth-rate-limit.middleware";
import { parseTrustProxy } from "../../../src/config/trust-proxy";

describe("auth rate limiting", () => {
    let server: Server;
    let baseUrl: string;
    const storeNames: string[] = [];

    beforeEach(async () => {
        storeNames.length = 0;
        setAuthRateLimitStoreFactory((name) => {
            storeNames.push(name);
            return undefined;
        });
        const app = express();
        app.set("trust proxy", parseTrustProxy("1"));
        app.use(express.json());
        app.post(
            "/login",
            createAuthRateLimit(1000),
            ...createAuthIdentifierRateLimit(3),
            (_req, res) => {
                res.status(200).json({ ok: true });
            },
        );
        await new Promise<void>((resolve) => {
            server = app.listen(0, "127.0.0.1", () => resolve());
        });
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
        setAuthRateLimitStoreFactory(undefined);
        await new Promise((resolve) => server.close(resolve));
    });

    function post(body: unknown, ip: string) {
        return fetch(`${baseUrl}/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Forwarded-For": ip,
            },
            body: JSON.stringify(body),
        });
    }

    it("gives each client its own budget for an identifier", async () => {
        for (let i = 0; i < 3; i++) {
            expect((await post({ identifier: "A@Example.com" }, "1.1.1.1")).status).toBe(200);
        }
        const blocked = await post({ identifier: " a@example.com " }, "1.1.1.1");
        expect(blocked.status).toBe(429);
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
        // Another client, or another identifier, is unaffected.
        expect((await post({ identifier: "a@example.com" }, "9.9.9.9")).status).toBe(200);
        expect((await post({ identifier: "b@example.com" }, "1.1.1.1")).status).toBe(200);
    });

    it("caps one identifier across many clients", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 101; i++) {
            const res = await post({ identifier: "c@example.com" }, `7.7.${Math.floor(i / 50)}.${i % 50}`);
            statuses.push(res.status);
        }
        expect(statuses.slice(0, 100).every((s) => s === 200)).toBe(true);
        expect(statuses[100]).toBe(429);
    });

    it("does not let a blocked client use up the shared ceiling", async () => {
        for (let i = 0; i < 120; i++) {
            await post({ identifier: "d@example.com" }, "8.8.8.8");
        }
        expect((await post({ identifier: "d@example.com" }, "8.8.4.4")).status).toBe(200);
    });

    it("limits by phone with formatting differences normalised", async () => {
        const formats = ["+84 901-234-567", "+84901234567", "+84 (901) 234567"];
        for (const [i, phone] of formats.entries()) {
            expect((await post({ phone }, "3.3.3.3")).status).toBe(200);
        }
        expect((await post({ identifier: "+84901234567" }, "3.3.3.3")).status).toBe(429);
        expect((await post({ identifier: "+84999999999" }, "3.3.3.3")).status).toBe(200);
    });

    it("does not apply the identifier limit to requests without an identifier", async () => {
        for (let i = 0; i < 6; i++) {
            expect((await post({}, "4.4.4.4")).status).toBe(200);
        }
    });

    it("keeps the per-IP limit, keyed on the forwarded client IP", async () => {
        const app = express();
        app.set("trust proxy", 1);
        app.post("/x", createAuthRateLimit(2), (_req, res) => {
            res.sendStatus(200);
        });
        const s = await new Promise<Server>((resolve) => {
            const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
        });
        const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/x`;
        const hit = (ip: string) =>
            fetch(url, { method: "POST", headers: { "X-Forwarded-For": ip } });
        try {
            expect((await hit("5.5.5.5")).status).toBe(200);
            expect((await hit("5.5.5.5")).status).toBe(200);
            expect((await hit("5.5.5.5")).status).toBe(429);
            expect((await hit("6.6.6.6")).status).toBe(200);
        } finally {
            await new Promise((resolve) => s.close(resolve));
        }
    });

    it("asks the pluggable store factory for each named limiter", () => {
        createAuthRateLimit(10);
        createAuthIdentifierRateLimit(5);
        expect(storeNames).toEqual(
            expect.arrayContaining(["ip-10", "identifier-primary", "identifier-primary-all", "identifier-secondary", "identifier-secondary-all"]),
        );
    });
});
