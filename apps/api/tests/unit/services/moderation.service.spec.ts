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
import { UserRateLimitGuard } from "../../../src/guards/user-rate-limit.guard";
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
const C1 = "55555555-5555-4555-8555-555555555555";
const M1 = "66666666-6666-4666-8666-666666666661";
const M2 = "66666666-6666-4666-8666-666666666662";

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
            findUnique: jest.fn().mockResolvedValue({ status: "published" }),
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
        conversation: {
            findUnique: jest.fn().mockResolvedValue(null),
            updateMany: jest.fn(),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
        message: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
        },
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
    it("stores chat evidence in its own columns, not in the description", async () => {
        const { prisma, service } = setup();
        prisma.user.findUnique.mockResolvedValue({ id: U2 });
        await service.createReport(
            U1,
            { targetType: "user", targetId: U2, reasonCode: "scam", description: "coc truoc" },
            { conversationId: C1, messageId: M2 },
        );
        expect(prisma.report.create.mock.calls[0][0].data).toEqual({
            reporterId: U1,
            reportedUserId: U2,
            conversationId: C1,
            messageId: M2,
            reasonCode: "scam",
            description: "coc truoc",
            status: "open",
        });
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
            data: {
                status: "hidden",
                moderationLockedAt: expect.any(Date),
                moderationLockReportId: R1,
            },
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
    it("shows the reported chat thread up to the reported message, without image keys", async () => {
        const { prisma, service } = setup();
        const at = new Date("2026-12-20T10:00:00Z");
        prisma.report.findUnique.mockResolvedValue({
            id: R1,
            conversationId: C1,
            messageId: M2,
            product: null,
        });
        prisma.conversation.findUnique.mockResolvedValue({
            id: C1,
            status: "active",
            product: { id: P1, title: "Xe dap" },
            buyer: { id: U1, displayName: "A" },
            seller: { id: U2, displayName: "B" },
        });
        prisma.message.findFirst.mockResolvedValue({ id: M2, createdAt: at });
        prisma.message.findMany.mockResolvedValue([
            { id: M2, senderId: U2, body: "chuyen khoan vao stk 0123456789", imageKeys: ["chat/k.jpg"], createdAt: at },
            { id: M1, senderId: U1, body: "https://x.com", imageKeys: [], createdAt: new Date(at.getTime() - 1000) },
        ]);
        const detail: any = await service.adminGet(U1, R1);
        expect(prisma.message.findMany.mock.calls[0][0]).toMatchObject({
            where: { conversationId: C1, createdAt: { lte: at } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        expect(detail.chat.messages.map((m: any) => [m.id, m.reported])).toEqual([
            [M1, false],
            [M2, true],
        ]);
        expect(detail.chat.messages[1].imageCount).toBe(1);
        expect(JSON.stringify(detail)).not.toContain("chat/k.jpg");
        expect(detail.chat.reportedMessageFound).toBe(true);
        // Signals come from the reported message only, not the reporter's link.
        expect(detail.scamSignals).toContain("bank_account");
        expect(detail.scamSignals).not.toContain("external_link");
    });
    it("keeps the report readable when the chat was deleted (evidence set to null)", async () => {
        const { prisma, service } = setup();
        prisma.report.findUnique.mockResolvedValue({ id: R1, conversationId: null, messageId: null, product: null });
        const detail: any = await service.adminGet(U1, R1);
        expect(detail.chat).toBeNull();
        expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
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
            [AccessTokenGuard, UserRateLimitGuard],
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

describe("moderation lock", () => {
    const decide = { decision: "resolved" as const, note: "n", hideProduct: true };
    const report = { reporterId: U1, productId: P1, product: null };

    it.each([
        ["published", true],
        ["sold", false],
    ])("locks a %s listing", async (status, hidden) => {
        const { prisma, service } = setup();
        prisma.report.findUnique.mockResolvedValue(report);
        prisma.product.findUnique.mockResolvedValue({ status });
        await expect(service.resolve(U2, R1, decide)).resolves.toMatchObject({
            productHidden: hidden,
            productLocked: true,
        });
        const { data } = prisma.product.update.mock.calls[0][0];
        expect(data.moderationLockedAt).toBeInstanceOf(Date);
        expect(data.moderationLockReportId).toBe(R1);
        expect(data.status).toBe(hidden ? "hidden" : undefined);
        expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            prisma.report.updateMany.mock.invocationCallOrder[0],
        );
    });

    it("unlocks once, audits and keeps the status", async () => {
        const { prisma, service } = setup();
        prisma.product.findUnique.mockResolvedValue({
            sellerId: U1,
            title: "t",
            status: "hidden",
            moderationLockedAt: new Date(),
            moderationLockReportId: R1,
        });
        await expect(service.unlockProduct(U2, P1)).resolves.toEqual({
            id: P1,
            status: "hidden",
            moderationLockedAt: null,
        });
        expect(prisma.product.update.mock.calls[0][0].data).toEqual({
            moderationLockedAt: null,
            moderationLockReportId: null,
        });
        expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe(
            "admin.product.unlock",
        );
    });

    it("does nothing for an unlocked listing and 404s an unknown one", async () => {
        const { prisma, service } = setup();
        prisma.product.findUnique.mockResolvedValue({
            sellerId: U1,
            status: "published",
            moderationLockedAt: null,
        });
        await service.unlockProduct(U2, P1);
        expect(prisma.product.update).not.toHaveBeenCalled();
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
        prisma.product.findUnique.mockResolvedValue(null);
        await expect(service.unlockProduct(U2, P1)).rejects.toThrow(
            NotFoundException,
        );
    });
});

describe("block changes and conversations", () => {
    it("blocks the conversations of the pair in both directions", async () => {
        const { prisma, service } = setup();
        prisma.user.findUnique.mockResolvedValue({ id: U2 });
        await service.block(U1, U2);
        expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
            where: {
                OR: [
                    { buyerId: U1, sellerId: U2 },
                    { buyerId: U2, sellerId: U1 },
                ],
            },
            data: { status: "blocked" },
        });
    });

    it("reopens only when neither side still blocks", async () => {
        const { prisma, service } = setup();
        prisma.block.count.mockResolvedValueOnce(1);
        await service.unblock(U1, U2);
        expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
        prisma.block.count.mockResolvedValueOnce(0);
        await service.unblock(U1, U2);
        expect(prisma.conversation.updateMany.mock.calls[0][0].data).toEqual({
            status: "active",
        });
    });
});

describe("report limits", () => {
    it("counts and creates under the reporter's row lock", async () => {
        const { prisma, service } = setup();
        prisma.product.findFirst.mockResolvedValue({ sellerId: U2 });
        await service.createReport(U1, {
            targetType: "product",
            targetId: P1,
            reasonCode: "scam",
            description: "",
        });
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            prisma.report.count.mock.invocationCallOrder[0],
        );
    });
});
