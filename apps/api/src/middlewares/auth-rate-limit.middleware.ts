import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";

const WINDOW_MS = 15 * 60 * 1000;
const message = {
    statusCode: 429,
    message: "Too many authentication attempts; try again later",
};

/**
 * Builds a rate-limit store for a named limiter. Return undefined to use the
 * default in-memory store.
 *
 * The default store is per-process: with N API instances the effective limit
 * is N times higher. To share counters across instances, install a store at
 * startup, before the app is created, e.g. with `rate-limit-redis`
 * (an optional dependency you add yourself; it is not required by this repo):
 *
 *   setAuthRateLimitStoreFactory((name) =>
 *       new RedisStore({ prefix: `rl:${name}:`, sendCommand: (...a) => client.sendCommand(a) }));
 */
export type AuthRateLimitStoreFactory = (name: string) => Store | undefined;

let storeFactory: AuthRateLimitStoreFactory = () => undefined;

export function setAuthRateLimitStoreFactory(
    factory: AuthRateLimitStoreFactory | undefined,
): void {
    storeFactory = factory ?? (() => undefined);
}

// Only a trusted web server can partition the API's auth bucket by its client.
// Unsigned/expired headers always fall back to the existing IP-based limiter.
export function authRateLimitKey(request: Request): string {
    const secret = process.env.BFF_SHARED_SECRET;
    const client = request.get("X-ReOwn-BFF-Client") ?? "";
    const time = request.get("X-ReOwn-BFF-Time") ?? "";
    const signature = request.get("X-ReOwn-BFF-Signature") ?? "";
    if (
        secret &&
        secret.length >= 32 &&
        /^[a-f0-9]{64}$/.test(client) &&
        /^\d{10}$/.test(time) &&
        /^[a-f0-9]{64}$/.test(signature) &&
        Math.abs(Date.now() / 1000 - Number(time)) <= 60
    ) {
        const expected = createHmac("sha256", secret)
            .update(`${client}:${time}`)
            .digest();
        if (timingSafeEqual(expected, Buffer.from(signature, "hex")))
            return `bff:${client}`;
    }
    return ipKeyGenerator(request.ip ?? "127.0.0.1");
}

/** Per-IP (or trusted-BFF-client) limiter. An explicit store (e.g. Redis) wins over the factory. */
export function createAuthRateLimit(
    limit = 10,
    store?: Store,
    name = `ip-${limit}`,
) {
    return rateLimit({
        windowMs: WINDOW_MS,
        limit,
        keyGenerator: authRateLimitKey,
        passOnStoreError: false,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        store: store ?? storeFactory(name),
        message,
    });
}

function normalizePhone(value: string): string {
    return value.replace(/[\s().-]/g, "");
}

function text(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim().toLowerCase();
    return trimmed || undefined;
}

type Body = Record<string, unknown>;

const keyOf = (value: unknown) => {
    const v = text(value);
    return v && (v.includes("@") ? v : normalizePhone(v));
};

const extractors = {
    // Login `identifier` (email or phone), or legacy email/phone, or register email.
    primary: (b: Body) =>
        keyOf(b.identifier) ?? keyOf(b.email) ?? keyOf(b.phone),
    // Register's phone, counted separately when an email is also supplied.
    secondary: (b: Body) =>
        (keyOf(b.identifier) ?? keyOf(b.email)) ? keyOf(b.phone) : undefined,
};

/** Ceiling per identifier across all clients, per window. */
export const IDENTIFIER_GLOBAL_LIMIT = 100;

type Slot = keyof typeof extractors;

function createIdentifierLimit(
    slot: Slot,
    scope: "client" | "all",
    limit: number,
    store?: Store,
) {
    const extract = extractors[slot];
    const bodyOf = (req: Request): Body =>
        req.body && typeof req.body === "object" ? (req.body as Body) : {};
    return rateLimit({
        windowMs: WINDOW_MS,
        limit,
        passOnStoreError: false,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        store:
            store ??
            storeFactory(
                `identifier-${slot}${scope === "all" ? "-all" : ""}`,
            ),
        // Requests without a usable identifier are left to the per-IP limiter.
        skip: (req) => extract(bodyOf(req)) === undefined,
        // Both scopes may share one Redis prefix, so the key carries the scope.
        keyGenerator: (req) => {
            const id = createHash("sha256")
                .update(extract(bodyOf(req)) ?? "none")
                .digest("hex");
            return scope === "all"
                ? `all:${id}`
                : `client:${id}:${authRateLimitKey(req)}`;
        },
        handler: (_req, _res, next) =>
            next(new HttpException(message, HttpStatus.TOO_MANY_REQUESTS)),
    });
}

export function readIdentifierLimit(
    raw = process.env.AUTH_IDENTIFIER_RATE_LIMIT,
): number {
    const value = Number(raw);
    return raw && Number.isInteger(value) && value >= 1 ? value : 10;
}

/**
 * Per-identifier (email/phone) limiters. They count only requests that reach
 * them, so run them after CSRF and captcha checks. The main budget is per
 * identifier and client (AUTH_IDENTIFIER_RATE_LIMIT per 15 minutes, default
 * 10); a much higher ceiling per identifier covers rotating clients. The order
 * matters: a client over its own budget does not consume the shared ceiling.
 */
export function createAuthIdentifierRateLimit(
    limit = readIdentifierLimit(),
    storeFor: (slot: Slot) => Store | undefined = () => undefined,
) {
    const ceiling = Math.max(IDENTIFIER_GLOBAL_LIMIT, limit);
    return (["primary", "secondary"] as const).flatMap((slot) => [
        createIdentifierLimit(slot, "client", limit, storeFor(slot)),
        createIdentifierLimit(slot, "all", ceiling, storeFor(slot)),
    ]);
}
