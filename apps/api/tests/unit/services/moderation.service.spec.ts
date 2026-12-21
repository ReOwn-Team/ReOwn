import "reflect-metadata";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import {
    BadRequestException,
    ConflictException,
    HttpException,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import {
    AdminModerationController,
    ModerationController,
} from "../../../src/controllers/moderation.controller";
import { AccessTokenGuard } from "../../../src/guards/access-token.guard";
import { AdminGuard } from "../../../src/inspection/admin.guard";
import { KeywordFilterService } from "../../../src/services/keyword-filter.service";
import {
    ModerationService,
    REPORT_HOURLY_LIMIT,
} from "../../../src/services/moderation.service";
import { PrismaService } from "../../../src/prisma/prisma.service";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const R1 = "44444444-4444-4444-8444-444444444444";

function setup() {
    const prisma: any = {
        report: {
            count: jest.fn().mockResolvedValue(0),
            findFirst: jest.fn().mockResolvedValue(null),
            findUnique: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: R1 }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        product: {
            findFirst: jest.fn(),
            update: jest.fn(),
        },
        user: { findUnique: jest.fn() },
        block: {
            upsert: jest.fn(),
            deleteMany: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
        },
        bannedKeyword: {
            findMany: jest.fn().mockResolvedValue([]),
            findUnique: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockResolvedValue({ id: P1, keyword: "x" }),
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        auditLog: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn((fn: any) => fn(prisma));
    const filter = new KeywordFilterService(prisma as unknown as PrismaService);
    const service = new ModerationService(
        prisma as unknown as PrismaService,
        filter,
    );
    return { prisma, service, filter };
}

describe("reports", () => {
    const input = {
        targetType: "product" as const,
        targetId: P1,
        reasonCode: "scam" as const,
        description: "",
    };
    it("creates a report for a product of someone else", async () => {
        const { prisma, service } = setup();
        prisma.product.findFirst.mockResolvedValue({ sellerId: U2 });
        await service.createReport(U1, input);
        expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({
            reporterId: U1,
            productId: P1,
            status: "open",
        });
    });
    it("rejects own listing, missing target, self and duplicates", async () => {
        const { prisma, service } = setup();
        prisma.product.findFirst.mockResolvedValue({ sellerId: U1 });
        await expect(service.createReport(U1, input)).rejects.toThrow(
            BadRequestException,
        );
        prisma.product.findFirst.mockResolvedValue(null);
        await expect(service.createReport(U1, input)).rejects.toThrow(
            NotFoundException,
        );
        await expect(
            service.createReport(U1, {
                ...input,
                targetType: "user",
                targetId: U1,
            }),
        ).rejects.toThrow(BadRequestException);
        prisma.product.findFirst.mockResolvedValue({ sellerId: U2 });
        prisma.report.findFirst.mockResolvedValue({ id: R1 });
        await expect(service.createReport(U1, input)).rejects.toThrow(
            ConflictException,
        );
        expect(prisma.report.create).not.toHaveBeenCalled();
    });
    it("rate-limits per reporter", async () => {
        const { prisma, service } = setup();
        prisma.report.count.mockResolvedValue(REPORT_HOURLY_LIMIT);
        const error = await service.createReport(U1, input).catch((e) => e);
        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(429);
        expect(prisma.report.count.mock.calls[0][0].where.reporterId).toBe(U1);
    });
});

describe("blocks", () => {
    it("cannot block self or unknown user; is idempotent", async () => {
        const { prisma, service } = setup();
        await expect(service.block(U1, U1)).rejects.toThrow(BadRequestException);
        prisma.user.findUnique.mockResolvedValue(null);
        await expect(service.block(U1, U2)).rejects.toThrow(NotFoundException);
        prisma.user.findUnique.mockResolvedValue({ id: U2 });
        await service.block(U1, U2);
        expect(prisma.block.upsert).toHaveBeenCalled();
    });
    it("unblock only touches the caller's own rows", async () => {
        const { prisma, service } = setup();
        await service.unblock(U1, U2);
        expect(prisma.block.deleteMany).toHaveBeenCalledWith({
            where: { blockerId: U1, blockedId: U2 },
        });
    });
    it("isBlockedEitherWay checks both directions", async () => {
        const { prisma, service } = setup();
        prisma.block.count.mockResolvedValue(1);
        expect(await service.isBlockedEitherWay(U1, U2)).toBe(true);
        expect(prisma.block.count.mock.calls[0][0].where.OR).toHaveLength(2);
    });
});

describe("admin queue", () => {
    it("audits list, view, assign and resolve", async () => {
        const { prisma, service } = setup();
        await service.adminList(U1, 25);
        prisma.report.findUnique.mockResolvedValue({
            id: R1,
            product: { title: "a", description: "https://x.com" },
        });
        const detail = await service.adminGet(U1, R1);
        expect(detail.scamSignals).toContain("external_link");
        await service.assign(U1, R1);
        prisma.report.findUnique.mockResolvedValue({ productId: P1 });
        const result = await service.resolve(U1, R1, {
            decision: "resolved",
            note: "ok",
            hideProduct: true,
        });
        expect(result.productHidden).toBe(true);
        expect(prisma.product.update).toHaveBeenCalledWith({
            where: { id: P1 },
            data: { status: "hidden" },
        });
        const actions = prisma.auditLog.create.mock.calls.map(
            (c: any) => c[0].data.action,
        );
        expect(actions).toEqual([
            "admin.reports.list",
            "admin.report.view",
            "admin.report.assign",
            "admin.report.resolve",
        ]);
    });
    it("returns 404 or 409 when the transition does not apply", async () => {
        const { prisma, service } = setup();
        prisma.report.updateMany.mockResolvedValue({ count: 0 });
        prisma.report.findUnique.mockResolvedValue(null);
        await expect(service.assign(U1, R1)).rejects.toThrow(NotFoundException);
        prisma.report.findUnique.mockResolvedValue({ id: R1 });
        await expect(
            service.resolve(U1, R1, {
                decision: "dismissed",
                note: "n",
                hideProduct: false,
            }),
        ).rejects.toThrow(ConflictException);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });
    it("refuses to close an order dispute through the generic resolve", async () => {
        const { prisma, service } = setup();
        prisma.report.findUnique.mockResolvedValue({
            reasonCode: "order_dispute",
            orderId: P1,
        });
        await expect(
            service.resolve(U1, R1, {
                decision: "resolved",
                note: "n",
                hideProduct: false,
            }),
        ).rejects.toThrow(ConflictException);
        expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });
    it("dispute resolution endpoint is admin-only", () => {
        const {
            AdminOrderDisputesController,
        } = require("../../../src/controllers/orders.controller");
        expect(
            Reflect.getMetadata(GUARDS_METADATA, AdminOrderDisputesController),
        ).toEqual([AccessTokenGuard, AdminGuard]);
    });
    it("controllers require auth, admin ones also the admin role", () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, ModerationController)).toEqual(
            [AccessTokenGuard],
        );
        expect(
            Reflect.getMetadata(GUARDS_METADATA, AdminModerationController),
        ).toEqual([AccessTokenGuard, AdminGuard]);
    });
});

describe("banned keywords", () => {
    it("normalizes on add, audits, and invalidates the cache", async () => {
        const { prisma, service, filter } = setup();
        prisma.bannedKeyword.findMany.mockResolvedValue([{ keyword: "demo" }]);
        await expect(filter.assertAllowed("a DEMO b")).rejects.toThrow(
            UnprocessableEntityException,
        );
        prisma.bannedKeyword.findMany.mockResolvedValue([]);
        await expect(filter.assertAllowed("a demo b")).rejects.toThrow(); // cached
        await service.addKeyword(U1, "  Hàng Cấm ");
        expect(prisma.bannedKeyword.create.mock.calls[0][0].data.keyword).toBe(
            "hang cam",
        );
        await expect(filter.assertAllowed("a demo b")).resolves.toBeUndefined();
        expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe(
            "admin.keyword.add",
        );
    });
    it("removal of unknown id is 404 and not audited", async () => {
        const { prisma, service } = setup();
        prisma.bannedKeyword.deleteMany.mockResolvedValue({ count: 0 });
        await expect(service.removeKeyword(U1, P1)).rejects.toThrow(
            NotFoundException,
        );
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });
});
