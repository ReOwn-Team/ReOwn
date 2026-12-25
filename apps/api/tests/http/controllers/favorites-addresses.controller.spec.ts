import type { INestApplication } from "@nestjs/common";
import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import type { AddressInfo } from "node:net";
import { AddressesController } from "../../../src/controllers/addresses.controller";
import { FavoritesController } from "../../../src/controllers/favorites.controller";
import { configureHttp } from "../../../src/config/http.config";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { UserRateLimitGuard } from "../../../src/guards/user-rate-limit.guard";
import { AuthCookieProvider } from "../../../src/providers/auth-cookie.provider";
import { AddressesService } from "../../../src/services/addresses.service";
import { FavoritesService } from "../../../src/services/favorites.service";

const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const uuid = "33333333-3333-4333-8333-333333333333";
const body = {
    recipientName: "An",
    phone: "0901 234 567",
    province: "HCM",
    district: "Go Vap",
    ward: "Hanh Thong",
    line1: "12 Nguyen Van Bao",
};

describe("favorites and addresses HTTP", () => {
    let app: INestApplication;
    let base: string;
    const addresses = {
        list: jest.fn(async (id: string) => ({ items: [], id })),
        create: jest.fn(async (id: string, input: unknown) => ({ id, input })),
        get: jest.fn(async (..._a: unknown[]) => ({})),
        update: jest.fn(async (..._a: unknown[]) => ({})),
        setDefault: jest.fn(async (..._a: unknown[]) => ({})),
        remove: jest.fn(async (..._a: unknown[]) => undefined),
    };
    const favorites = {
        list: jest.fn(async (..._a: unknown[]) => ({ items: [], nextCursor: null })),
        ids: jest.fn(async (..._a: unknown[]) => ({ productIds: [] })),
        save: jest.fn(async (_u: string, productId: string) => ({ productId, saved: true })),
        remove: jest.fn(async (..._a: unknown[]) => undefined),
    };
    // Token "alice"/"bob" maps to a user; anything else is unauthenticated.
    const fakeAuth = {
        canActivate(context: ExecutionContext) {
            const request = context.switchToHttp().getRequest<{ headers: Record<string, string>; user?: { id: string } }>();
            const token = request.headers.authorization?.replace("Bearer ", "");
            const id = token === "alice" ? alice : token === "bob" ? bob : undefined;
            if (!id) throw new UnauthorizedException();
            request.user = { id };
            return true;
        },
    };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [FavoritesController, AddressesController],
            providers: [
                UserRateLimitGuard,
                { provide: AddressesService, useValue: addresses },
                { provide: FavoritesService, useValue: favorites },
                { provide: AuthCookieProvider, useValue: { clientOrigin: "http://localhost:5173" } },
            ],
        })
            .overrideGuard(AccessTokenGuard)
            .useValue(fakeAuth)
            .compile();
        app = moduleRef.createNestApplication({ logger: false });
        configureHttp(app);
        await app.listen(0);
        base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
    });
    afterAll(() => app.close());

    const call = (path: string, token: string | undefined, init: RequestInit = {}) =>
        fetch(`${base}${path}`, {
            ...init,
            headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        });

    it("requires authentication on every route", async () => {
        for (const [method, path] of [
            ["GET", "/favorites"], ["GET", "/favorites/ids"], ["PUT", `/favorites/${uuid}`],
            ["DELETE", `/favorites/${uuid}`], ["GET", "/addresses"], ["POST", "/addresses"],
            ["PATCH", `/addresses/${uuid}`], ["DELETE", `/addresses/${uuid}`], ["POST", `/addresses/${uuid}/default`],
        ] as const)
            expect((await call(path, undefined, { method })).status).toBe(401);
    });

    it("passes the authenticated user's id (never a client-supplied one) to services", async () => {
        const created = await call("/addresses", "alice", { method: "POST", body: JSON.stringify(body) });
        expect(created.status).toBe(201);
        expect(addresses.create).toHaveBeenCalledWith(alice, expect.objectContaining({ phone: "0901234567" }));
        await call(`/addresses/${uuid}`, "bob", { method: "DELETE" });
        expect(addresses.remove).toHaveBeenCalledWith(bob, uuid);
        await call(`/favorites/${uuid}`, "bob", { method: "PUT" });
        expect(favorites.save).toHaveBeenCalledWith(bob, uuid);
        // A userId in the body is rejected, not honoured.
        const spoof = await call("/addresses", "alice", { method: "POST", body: JSON.stringify({ ...body, userId: bob }) });
        expect(spoof.status).toBe(400);
    });

    it("validates input", async () => {
        expect((await call("/addresses", "alice", { method: "POST", body: JSON.stringify({ ...body, phone: "123" }) })).status).toBe(400);
        expect((await call("/addresses", "alice", { method: "POST", body: JSON.stringify({ ...body, line1: "x" }) })).status).toBe(400);
        expect((await call(`/addresses/${uuid}`, "alice", { method: "PATCH", body: "{}" })).status).toBe(400);
        expect((await call("/addresses/not-a-uuid", "alice", { method: "DELETE" })).status).toBe(400);
        expect((await call("/favorites/not-a-uuid", "alice", { method: "PUT" })).status).toBe(400);
        expect((await call("/favorites?limit=999", "alice")).status).toBe(400);
        expect((await call("/favorites?cursor=nope", "alice")).status).toBe(400);
    });

    it("answers 204 for removals and limits writes per user, not per client", async () => {
        expect((await call(`/favorites/${uuid}`, "alice", { method: "DELETE" })).status).toBe(204);
        let limited = 0;
        for (let i = 0; i < 70; i++)
            if ((await call(`/favorites/${uuid}`, "alice", { method: "PUT" })).status === 429) limited++;
        expect(limited).toBeGreaterThan(0);
        const blocked = await call(`/favorites/${uuid}`, "alice", { method: "PUT" });
        expect(blocked.headers.get("retry-after")).toBeTruthy();
        // Another user from the same client is unaffected.
        expect((await call(`/favorites/${uuid}`, "bob", { method: "PUT" })).status).toBe(200);
    });
});
