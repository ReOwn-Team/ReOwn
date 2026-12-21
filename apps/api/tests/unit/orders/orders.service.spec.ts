import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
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
        payments: [{ status: "pending", provider: "cash" }],
        reviews: [],
        ...over,
    };
}

function setup() {
    const prisma: any = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        order: {
            findUnique: jest.fn(),
            findFirst: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
            findUniqueOrThrow: jest.fn(),
            create: jest.fn(),
            count: jest.fn().mockResolvedValue(0),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        product: {
            findFirst: jest.fn(),
            findUniqueOrThrow: jest.fn().mockResolvedValue({ amount: 1 }),
            update: jest.fn(),
        },
        payment: { create: jest.fn(), updateMany: jest.fn() },
        auditLog: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
        report: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn((fn: any) => fn(prisma));
    return { prisma, service: new OrdersService(prisma as PrismaService) };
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

describe("ReviewsService", () => {
    function reviews() {
        const prisma: any = {
            order: { findFirst: jest.fn() },
            review: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
            user: { findFirst: jest.fn() },
        };
        return { prisma, service: new ReviewsService(prisma as PrismaService) };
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
