import { Logger, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { OrdersService } from "../../../src/services/orders.service";
import { ReviewsService } from "../../../src/services/reviews.service";
import { createOrderSchema } from "../../../src/dtos/order.dto";
import type { PrismaService } from "../../../src/prisma/prisma.service";

const BUYER = "11111111-1111-4111-8111-111111111111";
const SELLER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const KEY = "66666666-6666-4666-8666-666666666666";
const user = (id: string) =>
    ({ id, displayName: "Tên " + id[0], phone: "0900000000" }) as any;

function orderRow(over: Record<string, unknown> = {}) {
    return {
        id: ORDER,
        orderCode: "RO-1",
        idempotencyKey: KEY,
        productId: PRODUCT,
        buyerId: BUYER,
        sellerId: SELLER,
        productSnapshot: {},
        itemPrice: 1000,
        shippingFee: 0,
        platformFee: 0,
        amount: 1,
        totalPrice: 1000,
        paymentMethod: "cash",
        fulfillmentMethod: "meetup",
        recipientName: "A",
        recipientPhone: "0900000000",
        meetupLocation: "HCM",
        buyerNote: [],
        status: "pending",
        reservationExpiresAt: null,
        confirmedAt: null,
        cancelledById: null,
        cancellationReason: null,
        completedAt: null,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        updatedAt: new Date("2026-12-01T00:00:00Z"),
        product: { slug: "laptop-abc" },
        payments: [{ status: "pending", provider: "cash" }],
        reviews: [],
        ...over,
    };
}

function setup() {
    const prisma: any = {
        $queryRaw: jest.fn().mockResolvedValue([
            { id: BUYER, status: "active" },
            { id: SELLER, status: "active" },
            { id: OTHER, status: "active" },
        ]),
        order: {
            findUnique: jest.fn(),
            findFirst: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
            findUniqueOrThrow: jest.fn(),
            create: jest.fn(),
            count: jest.fn().mockResolvedValue(0),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            update: jest.fn(),
        },
        product: {
            findFirst: jest.fn(),
            findUniqueOrThrow: jest.fn().mockResolvedValue({ amount: 1 }),
            update: jest.fn(),
        },
        payment: { create: jest.fn(), updateMany: jest.fn() },
        auditLog: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
        report: {
            create: jest.fn(),
            findUnique: jest.fn(),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
    };
    prisma.$transaction = jest.fn((fn: any) => fn(prisma));
    const moderation = { isBlockedEitherWay: jest.fn().mockResolvedValue(false) };
    return {
        prisma,
        moderation,
        service: new OrdersService(prisma as PrismaService, moderation as any),
    };
}
const product = (over: Record<string, unknown> = {}) => ({
    id: PRODUCT,
    sellerId: SELLER,
    status: "published",
    reviewStatus: "approved",
    price: 1000,
    title: "t",
    condition: "c",
    location: "HCM",
    fulfillmentMethods: ["meetup", "shipping"],
    category: { name: "Laptop" },
    seller: { id: SELLER, displayName: "S", status: "active" },
    images: [],
    ...over,
});
const input = (over: object = {}) =>
    createOrderSchema.parse({ idempotencyKey: KEY, productId: PRODUCT, ...over });

describe("OrdersService.create", () => {
    it("rejects unimplemented payment methods and shipping as in development", async () => {
        const { service } = setup();
        await expect(service.create(user(BUYER), input({ paymentMethod: "vnpay" }))).rejects.toMatchObject({ status: 422 });
        await expect(service.create(user(BUYER), input({ fulfillmentMethod: "shipping" }))).rejects.toMatchObject({ status: 422 });
    });

    it("places a cash order, holds the stock and creates a pending payment", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValue(null);
        prisma.product.findFirst.mockResolvedValue(product());
        prisma.order.create.mockResolvedValue(orderRow());
        prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow());
        const result = await service.create(user(BUYER), input());
        expect(result.status).toBe("pending");
        expect(result.actions).toEqual(["cancel"]);
        const data = prisma.order.create.mock.calls[0][0].data;
        expect(data).toMatchObject({ buyerId: BUYER, sellerId: SELLER, paymentMethod: "cash", shippingFee: 0, platformFee: 0, totalPrice: 1000 });
        expect(prisma.payment.create.mock.calls[0][0].data).toMatchObject({ provider: "cash", status: "pending", amount: 1000 });
        expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { amount: { decrement: 1 } } });
    });

    it("returns the existing order for a retried idempotency key without writing", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValue(orderRow());
        const result = await service.create(user(BUYER), input());
        expect(result.id).toBe(ORDER);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("does not leak another buyer's order through a reused key", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValue(orderRow());
        await expect(service.create(user(OTHER), input())).rejects.toBeInstanceOf(ConflictException);
    });

    it("recovers from a concurrent duplicate insert (unique violation) by replaying", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(orderRow());
        prisma.product.findFirst.mockResolvedValue(product());
        prisma.order.create.mockRejectedValue({ code: "P2002", meta: { target: ["idempotency_key"] } });
        const result = await service.create(user(BUYER), input());
        expect(result.id).toBe(ORDER);
    });

    it("blocks buying your own listing, unpublished listings and reserved items", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValue(null);
        prisma.product.findFirst.mockResolvedValue(product());
        await expect(service.create(user(SELLER), input())).rejects.toBeInstanceOf(ForbiddenException);
        prisma.product.findFirst.mockResolvedValue(product({ status: "hidden" }));
        await expect(service.create(user(BUYER), input())).rejects.toBeInstanceOf(NotFoundException);
        prisma.product.findFirst.mockResolvedValue(product());
        prisma.order.count.mockResolvedValue(1);
        await expect(service.create(user(BUYER), input())).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it("releases expired reservations before checking availability", async () => {
        const { service, prisma } = setup();
        prisma.order.findUnique.mockResolvedValue(null);
        prisma.product.findFirst.mockResolvedValue(product());
        prisma.order.findMany.mockResolvedValue([{ id: "old", amount: 1 }]);
        prisma.order.create.mockResolvedValue(orderRow());
        prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow());
        await service.create(user(BUYER), input());
        expect(prisma.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cancellationReason: "reservation_expired" }) }));
    });
});

describe("OrdersService access control and transitions", () => {
    it("returns 404 for orders of strangers (IDOR)", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(null);
        await expect(service.get(user(OTHER), ORDER)).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.order.findFirst.mock.calls[0][0].where).toMatchObject({ id: ORDER, OR: [{ buyerId: OTHER }, { sellerId: OTHER }] });
        await expect(service.act(user(OTHER), ORDER, "cancel")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("hides the buyer phone from the seller until the order is confirmed", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow());
        expect((await service.get(user(SELLER), ORDER)).recipientPhone).toBeNull();
        prisma.order.findFirst.mockResolvedValue(orderRow({ status: "confirmed" }));
        expect((await service.get(user(SELLER), ORDER)).recipientPhone).toBe("0900000000");
    });

    it("forbids the wrong role and invalid states", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow());
        await expect(service.act(user(BUYER), ORDER, "confirm")).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.act(user(SELLER), ORDER, "handover")).rejects.toBeInstanceOf(ConflictException);
        await expect(service.act(user(BUYER), ORDER, "receive")).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.order.updateMany).not.toHaveBeenCalled();
    });

    it("loses the race gracefully when the status changed concurrently", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow());
        prisma.order.updateMany.mockResolvedValue({ count: 0 });
        await expect(service.act(user(SELLER), ORDER, "confirm")).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it("cancel returns the stock and cancels the payment", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow());
        await service.act(user(BUYER), ORDER, "cancel", "đổi ý");
        expect(prisma.order.updateMany.mock.calls[0][0].data).toMatchObject({ status: "cancelled", cancelledById: BUYER, cancellationReason: "đổi ý" });
        expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { amount: { increment: 1 } } });
        expect(prisma.payment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "cancelled" } }));
    });

    it("receive completes the order, marks cash paid and the product sold", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow({ status: "handed_over" }));
        await service.act(user(BUYER), ORDER, "receive");
        expect(prisma.payment.updateMany.mock.calls[0][0].data).toMatchObject({ status: "paid" });
        expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { status: "sold" } });
    });

    it("dispute files a report against the counterpart", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow({ status: "handed_over" }));
        await service.act(user(BUYER), ORDER, "dispute", "Hàng không đúng mô tả");
        expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({ reporterId: BUYER, reportedUserId: SELLER, orderId: ORDER, reasonCode: "order_dispute" });
    });
});

describe("OrdersService integration rules", () => {
    const HOUR = 3_600_000;
    afterEach(() => {
        delete process.env.MAX_PENDING_ORDERS_PER_BUYER;
    });

    it("refuses an order between users who blocked each other (either way)", async () => {
        const { service, prisma, moderation } = setup();
        prisma.order.findUnique.mockResolvedValue(null);
        prisma.product.findFirst.mockResolvedValue(product());
        moderation.isBlockedEitherWay.mockResolvedValue(true);
        await expect(service.create(user(BUYER), input())).rejects.toMatchObject({
            status: 403,
            response: expect.objectContaining({ error: "USER_BLOCKED" }),
        });
        expect(moderation.isBlockedEitherWay).toHaveBeenCalledWith(BUYER, SELLER);
        expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it("serializes real timestamps and the current slug", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow());
        const out = await service.get(user(BUYER), ORDER);
        expect(out.createdAt).toBe("2026-12-01T00:00:00.000Z");
        expect(out.productSlug).toBe("laptop-abc");
        expect(out.completedAt).toBeNull();
        expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
    });

    it("buyer cannot mark received before the seller's handover, however long ago", async () => {
        const { service, prisma } = setup();
        const confirmedAt = new Date(Date.now() - 1000 * HOUR);
        prisma.order.findFirst.mockResolvedValue(orderRow({ status: "confirmed", confirmedAt }));
        await expect(service.act(user(BUYER), ORDER, "receive")).rejects.toMatchObject({
            status: 409,
            response: expect.objectContaining({ error: "RECEIVE_NOT_YET_ALLOWED" }),
        });
        expect(prisma.order.updateMany).not.toHaveBeenCalled();
        const view = await service.get(user(BUYER), ORDER);
        expect([...view.actions].sort()).toEqual(["cancel", "dispute"]);
        expect(view.buyerCanReceiveAt).toBeNull();
    });

    it("lets the buyer open a dispute on a confirmed order", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(orderRow({ status: "confirmed" }));
        await service.act(user(BUYER), ORDER, "dispute", "Người bán không đến điểm hẹn");
        expect(prisma.report.create).toHaveBeenCalled();
    });

    it("shows the seller the buyer phone only for accepted orders", async () => {
        const { service, prisma } = setup();
        const phoneFor = async (status: string, viewer: string) => {
            prisma.order.findFirst.mockResolvedValue(orderRow({ status }));
            return (await service.get(user(viewer), ORDER)).recipientPhone;
        };
        for (const status of ["pending", "cancelled"])
            expect(await phoneFor(status, SELLER)).toBeNull();
        for (const status of ["confirmed", "handed_over", "disputed", "completed"])
            expect(await phoneFor(status, SELLER)).toBe("0900000000");
        expect(await phoneFor("cancelled", BUYER)).toBe("0900000000");
    });

    function placeable() {
        const ctx = setup();
        ctx.prisma.order.findUnique.mockResolvedValue(null);
        ctx.prisma.product.findFirst.mockResolvedValue(product());
        ctx.prisma.order.create.mockResolvedValue(orderRow());
        ctx.prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow());
        return ctx;
    }

    it("locks both accounts in id order before the listing", async () => {
        const { service, prisma } = placeable();
        await service.create(user(BUYER), input());
        const sql = prisma.$queryRaw.mock.calls.map((c: any) => c[0].join("?"));
        expect(sql[0]).toContain("FROM users");
        expect(sql[0]).toContain("ORDER BY id FOR NO KEY UPDATE");
        expect(sql[1]).toContain("FROM products");
    });

    it.each([
        ["buyer", SELLER, 403],
        ["seller", BUYER, 404],
    ])("refuses an order when the %s account is not active", async (_who, onlyActive, status) => {
        const { service, prisma } = placeable();
        prisma.$queryRaw.mockResolvedValue([{ id: onlyActive, status: "active" }]);
        await expect(service.create(user(BUYER), input())).rejects.toMatchObject({ status });
        expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it("refuses a changed price and reports the current one", async () => {
        const { service, prisma } = placeable();
        await expect(service.create(user(BUYER), input({ expectedPrice: 900 }))).rejects.toMatchObject({
            status: 409,
            response: expect.objectContaining({ error: "PRICE_CHANGED", currentPrice: 1000 }),
        });
        expect(prisma.order.create).not.toHaveBeenCalled();
        await expect(service.create(user(BUYER), input({ expectedPrice: 1000 }))).resolves.toBeDefined();
    });

    it("limits unexpired pending orders per buyer (default 5, configurable)", async () => {
        const { service, prisma } = placeable();
        const pendingCount = (n: number) =>
            prisma.order.count.mockImplementation(async (args: any) => (args.where.buyerId ? n : 0));
        pendingCount(5);
        await expect(service.create(user(BUYER), input())).rejects.toMatchObject({
            status: 409,
            response: expect.objectContaining({ error: "TOO_MANY_PENDING_ORDERS" }),
        });
        expect(prisma.order.create).not.toHaveBeenCalled();
        pendingCount(4);
        await expect(service.create(user(BUYER), input())).resolves.toBeDefined();
        process.env.MAX_PENDING_ORDERS_PER_BUYER = "2";
        pendingCount(2);
        await expect(service.create(user(BUYER), input())).rejects.toBeInstanceOf(ConflictException);
    });

    it("replays instead of failing when a concurrent retry already placed the order", async () => {
        const { service, prisma } = placeable();
        prisma.order.findUnique.mockResolvedValueOnce(null).mockResolvedValue(orderRow());
        prisma.order.count.mockResolvedValue(9);
        await expect(service.create(user(BUYER), input())).resolves.toMatchObject({ id: ORDER });
    });

    it("refuses to confirm an expired reservation", async () => {
        const { service, prisma } = setup();
        prisma.order.findFirst.mockResolvedValue(
            orderRow({ reservationExpiresAt: new Date(Date.now() - HOUR) }),
        );
        await expect(service.act(user(SELLER), ORDER, "confirm")).rejects.toMatchObject({ status: 409 });
        expect(prisma.order.updateMany).not.toHaveBeenCalled();
    });

    it("sweeps expired reservations and returns the stock", async () => {
        const { service, prisma } = setup();
        prisma.order.findMany
            .mockResolvedValueOnce([{ productId: PRODUCT }])
            .mockResolvedValueOnce([{ id: ORDER, amount: 1 }]);
        await service.releaseAllExpired();
        expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { amount: { increment: 1 } } });
        expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe("order.expired");
    });

    it("keeps sweeping after one listing fails", async () => {
        const { service, prisma } = setup();
        prisma.order.findMany
            .mockResolvedValueOnce([{ productId: "bad" }, { productId: PRODUCT }])
            .mockResolvedValueOnce([{ id: ORDER, amount: 1 }]);
        prisma.$transaction.mockRejectedValueOnce(new Error("bad row"));
        const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
        try {
            await service.releaseAllExpired();
            expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { amount: { increment: 1 } } });
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });

    describe("admin dispute resolution", () => {
        const REPORT = "77777777-7777-4777-8777-777777777777";
        const ADMIN = "88888888-8888-4888-8888-888888888888";
        const dispute = (over: object = {}) => ({
            id: REPORT,
            reasonCode: "order_dispute",
            orderId: ORDER,
            status: "open",
            ...over,
        });

        it("completes a disputed order: cash paid, product sold, reports closed, audited", async () => {
            const { service, prisma } = setup();
            prisma.report.findUnique.mockResolvedValue(dispute());
            prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow({ status: "disputed" }));
            const out = await service.resolveDispute(ADMIN, REPORT, { outcome: "completed", note: "Đã giao đủ" });
            expect(out).toEqual({ reportId: REPORT, orderId: ORDER, status: "completed" });
            expect(prisma.order.update.mock.calls[0][0].data).toMatchObject({ status: "completed", completedAt: expect.any(Date) });
            expect(prisma.payment.updateMany.mock.calls[0][0].data).toMatchObject({ status: "paid" });
            expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { status: "sold" } });
            expect(prisma.report.updateMany.mock.calls[0][0]).toMatchObject({
                where: { orderId: ORDER, reasonCode: "order_dispute" },
                data: { status: "resolved", resolutionNote: "Đã giao đủ", assignedToId: ADMIN },
            });
            expect(prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({
                actorId: ADMIN,
                actorType: "admin",
                action: "admin.order.dispute_resolve",
                entityId: ORDER,
                metadata: { reportId: REPORT, to: "completed", note: "Đã giao đủ" },
            });
        });

        it("cancels a disputed order and returns the stock", async () => {
            const { service, prisma } = setup();
            prisma.report.findUnique.mockResolvedValue(dispute({ status: "in_review" }));
            prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow({ status: "disputed" }));
            await service.resolveDispute(ADMIN, REPORT, { outcome: "cancelled", note: "Không gặp được" });
            expect(prisma.order.update.mock.calls[0][0].data).toMatchObject({ status: "cancelled", cancellationReason: "admin: Không gặp được" });
            expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { amount: { increment: 1 } } });
            expect(prisma.payment.updateMany.mock.calls[0][0].data).toEqual({ status: "cancelled" });
        });

        it("rejects reports that are not open order disputes and orders not disputed", async () => {
            const { service, prisma } = setup();
            prisma.report.findUnique.mockResolvedValue(null);
            await expect(service.resolveDispute(ADMIN, REPORT, { outcome: "completed", note: "x" })).rejects.toBeInstanceOf(NotFoundException);
            prisma.report.findUnique.mockResolvedValue(dispute({ reasonCode: "scam" }));
            await expect(service.resolveDispute(ADMIN, REPORT, { outcome: "completed", note: "x" })).rejects.toMatchObject({ status: 400 });
            prisma.report.findUnique.mockResolvedValue(dispute({ status: "resolved" }));
            await expect(service.resolveDispute(ADMIN, REPORT, { outcome: "completed", note: "x" })).rejects.toBeInstanceOf(ConflictException);
            prisma.report.findUnique.mockResolvedValue(dispute());
            prisma.order.findUniqueOrThrow.mockResolvedValue(orderRow({ status: "completed" }));
            await expect(service.resolveDispute(ADMIN, REPORT, { outcome: "cancelled", note: "x" })).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.order.update).not.toHaveBeenCalled();
            expect(prisma.auditLog.create).not.toHaveBeenCalled();
        });
    });
});

describe("ReviewsService", () => {
    function reviews() {
        const prisma: any = {
            order: { findFirst: jest.fn() },
            review: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
            user: { findFirst: jest.fn() },
        };
        const keywords = { assertAllowed: jest.fn().mockResolvedValue(undefined) };
        return {
            prisma,
            keywords,
            service: new ReviewsService(prisma as PrismaService, keywords as any),
        };
    }
    const row = { id: ORDER, orderId: ORDER, reviewerId: BUYER, revieweeId: SELLER, rating: 5, comment: "", createdAt: new Date() };

    it("only allows reviews on completed orders by participants", async () => {
        const { service, prisma } = reviews();
        prisma.order.findFirst.mockResolvedValue(null);
        await expect(service.create(user(OTHER), ORDER, { rating: 5, comment: "" })).rejects.toBeInstanceOf(NotFoundException);
        prisma.order.findFirst.mockResolvedValue({ id: ORDER, status: "handed_over", buyerId: BUYER, sellerId: SELLER });
        await expect(service.create(user(BUYER), ORDER, { rating: 5, comment: "" })).rejects.toBeInstanceOf(ConflictException);
    });

    it("reviews the counterpart both ways and rejects duplicates", async () => {
        const { service, prisma } = reviews();
        prisma.order.findFirst.mockResolvedValue({ id: ORDER, status: "completed", buyerId: BUYER, sellerId: SELLER });
        prisma.review.create.mockResolvedValue(row);
        await service.create(user(BUYER), ORDER, { rating: 5, comment: "" });
        expect(prisma.review.create.mock.calls[0][0].data).toMatchObject({ reviewerId: BUYER, revieweeId: SELLER });
        await service.create(user(SELLER), ORDER, { rating: 4, comment: "ok" });
        expect(prisma.review.create.mock.calls[1][0].data).toMatchObject({ reviewerId: SELLER, revieweeId: BUYER });
        prisma.review.create.mockRejectedValue({ code: "P2002" });
        await expect(service.create(user(BUYER), ORDER, { rating: 5, comment: "" })).rejects.toBeInstanceOf(ConflictException);
    });

    it("does not store a comment the keyword filter refuses", async () => {
        const { service, prisma, keywords } = reviews();
        prisma.order.findFirst.mockResolvedValue({ id: ORDER, status: "completed", buyerId: BUYER, sellerId: SELLER });
        keywords.assertAllowed.mockRejectedValue(new ConflictException("refused"));
        await expect(service.create(user(BUYER), ORDER, { rating: 5, comment: "x" })).rejects.toThrow("refused");
        expect(keywords.assertAllowed).toHaveBeenCalledWith("x");
        expect(prisma.review.create).not.toHaveBeenCalled();
    });

    it("omits order and reviewer ids publicly but keeps them for participants", async () => {
        const { service, prisma } = reviews();
        const stored = { ...row, reviewer: { displayName: "B" } };
        prisma.user.findFirst.mockResolvedValue({ id: SELLER, displayName: "S", kycStatus: 0 });
        prisma.review.findMany.mockResolvedValue([stored]);
        const [publicReview] = (await service.forUser(SELLER, 20)).reviews;
        expect(publicReview).not.toHaveProperty("orderId");
        expect(publicReview).not.toHaveProperty("reviewerId");
        prisma.order.findFirst.mockResolvedValue({ id: ORDER });
        expect((await service.forOrder(user(BUYER), ORDER))[0]).toMatchObject({ orderId: ORDER, reviewerId: BUYER });
    });

    it("computes a public reputation from visible reviews and kycStatus", async () => {
        const { service, prisma } = reviews();
        prisma.user.findFirst.mockResolvedValue({ id: SELLER, displayName: "S", kycStatus: 2 });
        prisma.review.findMany.mockImplementation(async (args: any) =>
            args.include
                ? []
                : [{ rating: 5 }, { rating: 4 }, { rating: 5 }],
        );
        const out = await service.forUser(SELLER, 20);
        expect(out.reputation).toMatchObject({ reviewCount: 3, averageRating: 4.7, kycVerified: true });
        expect(prisma.review.findMany.mock.calls[0][0].where).toEqual({ revieweeId: SELLER, status: "visible" });
    });
});
