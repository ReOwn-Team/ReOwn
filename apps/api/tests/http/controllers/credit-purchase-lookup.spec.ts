import { VersioningType, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { AddressInfo } from "node:net";
import { CreditController } from "../../../src/credit/credit.controller";
import { CreditService } from "../../../src/credit/credit.service";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { PrismaService } from "../../../src/prisma/prisma.service";
import { AccessTokenProvider } from "../../../src/providers/access-token.provider";
import { SessionsService } from "../../../src/services/sessions.service";
import { UsersService } from "../../../src/services/users.service";

const key = "6d9f7ae8-0b21-4010-a458-d475a527034e";
const order = { id: "order", orderCode: "SIM-123", productId: "product", buyerId: "buyer", sellerId: "seller", totalPrice: 100, status: "paid", installmentPlans: [] };
describe("credit purchase lookup (HTTP)", () => {
    let app: INestApplication;
    let base: string;
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [CreditController],
            providers: [CreditService, AccessTokenGuard,
                { provide: PrismaService, useValue: { creditPurchase: { findUnique: async ({ where }: { where: { userId_idempotencyKey: { userId: string; idempotencyKey: string } } }) => where.userId_idempotencyKey.userId === "buyer" && where.userId_idempotencyKey.idempotencyKey === key ? { order } : null } } },
                { provide: AccessTokenProvider, useValue: { verify: (token: string) => ({ userId: token, familyId: "family" }) } },
                { provide: SessionsService, useValue: { assertActive: async () => {} } },
                { provide: UsersService, useValue: { findActiveProfile: async (id: string) => ({ id, role: "user" }) } },
            ],
        }).compile();
        app = module.createNestApplication();
        app.enableVersioning({ type: VersioningType.URI, prefix: "api/v", defaultVersion: "1" });
        await app.listen(0, "127.0.0.1");
        base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/credit/purchases/by-key`;
    });
    afterAll(async () => { await app?.close(); });
    const get = (id: string, token?: string) => fetch(`${base}/${id}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    it("requires authentication and hides other users' purchases", async () => {
        expect((await get(key)).status).toBe(401);
        expect((await get(key, "other")).status).toBe(404);
        expect((await get("invalid", "buyer")).status).toBe(400);
    });
    it("returns the buyer's order with no-store", async () => {
        const response = await get(key, "buyer");
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({ ...order, simulated: true });
    });
});
