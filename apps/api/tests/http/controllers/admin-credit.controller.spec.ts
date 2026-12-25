import { VersioningType, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import type { AddressInfo } from "node:net";
import { AdminCreditController } from "../../../src/credit/credit.controller";
import { CreditService } from "../../../src/credit/credit.service";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { AdminGuard } from "../../../src/inspection/admin.guard";
import { PrismaService } from "../../../src/prisma/prisma.service";
import { AccessTokenProvider } from "../../../src/providers/access-token.provider";
import { SessionsService } from "../../../src/services/sessions.service";
import { UsersService } from "../../../src/services/users.service";

const emptyId = "6d9f7ae8-0b21-4010-a458-d475a527034e";
const fundedId = "f410f086-a851-4b6f-bc49-94f9c79656a3";
const missingId = "edfa107a-d966-4868-b4fd-f76ac2f56f30";

describe("admin credit wallet (HTTP)", () => {
    let app: INestApplication;
    let base: string;
    const findUnique = jest.fn(async ({ where }: { where: { id: string } }) => {
        if (where.id === emptyId) return { creditWallet: null };
        if (where.id === fundedId)
            return { creditWallet: { creditLimit: 100, outstanding: 40 } };
        return null;
    });
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [AdminCreditController],
            providers: [
                CreditService,
                AccessTokenGuard,
                AdminGuard,
                { provide: PrismaService, useValue: { user: { findUnique } } },
                {
                    provide: AccessTokenProvider,
                    useValue: {
                        verify: (token: string) => ({
                            userId: token,
                            familyId: "family",
                        }),
                    },
                },
                {
                    provide: SessionsService,
                    useValue: { assertActive: async () => {} },
                },
                {
                    provide: UsersService,
                    useValue: {
                        findActiveProfile: async (id: string) => ({
                            id,
                            role: id === "admin" ? "admin" : "user",
                        }),
                    },
                },
            ],
        }).compile();
        app = module.createNestApplication();
        app.enableVersioning({
            type: VersioningType.URI,
            prefix: "api/v",
            defaultVersion: "1",
        });
        await app.listen(0, "127.0.0.1");
        base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1/admin/credit/users`;
    });
    afterAll(async () => {
        await app?.close();
    });
    const get = (id: string, token?: string) =>
        fetch(`${base}/${id}/limit`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

    it("requires authentication and administrator role", async () => {
        expect((await get(emptyId)).status).toBe(401);
        expect((await get(emptyId, "user")).status).toBe(403);
    });
    it("returns zero for an existing user without creating a wallet", async () => {
        const response = await get(emptyId, "admin");
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({
            creditLimit: 0,
            outstanding: 0,
            available: 0,
            currency: "VND",
            simulated: true,
        });
    });
    it("returns the current wallet balance", async () => {
        const response = await get(fundedId, "admin");
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            creditLimit: 100,
            outstanding: 40,
            available: 60,
            currency: "VND",
            simulated: true,
        });
    });
    it("requires expectedCreditLimit in limit updates", async () => {
        const response = await fetch(`${base}/${emptyId}/limit`, {
            method: "PUT",
            headers: {
                Authorization: "Bearer admin",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ creditLimit: 100 }),
        });
        expect(response.status).toBe(400);
    });
    it("returns 404 for an unknown user and 400 for an invalid UUID", async () => {
        expect((await get(missingId, "admin")).status).toBe(404);
        expect((await get("bad", "admin")).status).toBe(400);
    });
});
