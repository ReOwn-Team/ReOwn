import "reflect-metadata";
import { describe, expect, it, jest } from "@jest/globals";
import { ProductReviewService } from "../../../src/inspection/product-review.service";
import { ListingAlertsService } from "../../../src/notifications/listing-alerts.service";
import { NotificationsService } from "../../../src/notifications/notifications.service";
import { ListingManagementService } from "../../../src/services/listing-management.service";
import { ModerationService } from "../../../src/services/moderation.service";
import { OrdersService } from "../../../src/services/orders.service";
import { ReviewsService } from "../../../src/services/reviews.service";
import { SavedSearchesService } from "../../../src/services/saved-searches.service";

const BUYER = "11111111-1111-4111-8111-111111111111";
const SELLER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const REPORT = "66666666-6666-4666-8666-666666666666";
const REVIEW = "77777777-7777-4777-8777-777777777777";

const fn = (value?: unknown) =>
    jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue(value);

/** The real notification service over a mocked table, so failures are real. */
function center(broken = false) {
    const table = { create: fn({}), createMany: fn({ count: 1 }) };
    if (broken) {
        table.create.mockRejectedValue(new Error("notifications down"));
        table.createMany.mockRejectedValue(new Error("notifications down"));
    }
    const service = new NotificationsService({ notification: table } as never);
    const sent = () => table.create.mock.calls.map((call) => call[0].data);
    return { table, service, sent };
}

const user = (id: string) =>
    ({ id, displayName: "Người thử", phone: "0900000000" }) as never;

const orderRow = (status: string) => ({
    id: ORDER,
    orderCode: "RO-1",
    productId: PRODUCT,
    buyerId: BUYER,
    sellerId: SELLER,
    productSnapshot: {},
    itemPrice: 1000,
    totalPrice: 1000,
    amount: 1,
    status,
    reservationExpiresAt: null,
    confirmedAt: null,
    completedAt: null,
    cancelledById: null,
    cancellationReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    product: { slug: "tin" },
    payments: [],
    reviews: [],
});

function orders(status: string, broken = false) {
    const prisma: any = {
        $queryRaw: fn([]),
        order: {
            findFirst: fn(orderRow(status)),
            findUniqueOrThrow: fn(orderRow(status)),
            updateMany: fn({ count: 1 }),
            update: fn({}),
        },
        product: { update: fn({}) },
        payment: { updateMany: fn({}) },
        auditLog: { create: fn({}) },
        report: {
            create: fn({}),
            findUnique: fn({
                id: REPORT,
                reasonCode: "order_dispute",
                orderId: ORDER,
                status: "open",
            }),
            updateMany: fn({ count: 1 }),
        },
    };
    prisma.$transaction = (work: any) => work(prisma);
    const notes = center(broken);
    const service = new OrdersService(prisma, {} as never, notes.service);
    return { prisma, notes, service };
}

describe("order notifications", () => {
    it.each([
        ["confirm", "pending", SELLER, BUYER, "confirmed"],
        ["handover", "confirmed", SELLER, BUYER, "handed_over"],
        ["receive", "handed_over", BUYER, SELLER, "completed"],
        ["cancel", "pending", BUYER, SELLER, "cancelled"],
        ["cancel", "confirmed", SELLER, BUYER, "cancelled"],
        ["dispute", "handed_over", BUYER, SELLER, "disputed"],
    ] as const)(
        "%s from %s tells only the other party",
        async (action, from, actor, recipient, to) => {
            const { service, notes } = orders(from);
            await service.act(user(actor), ORDER, action, "Lý do đủ dài");
            expect(notes.sent()).toEqual([
                {
                    userId: recipient,
                    type: "order_update",
                    payload: expect.objectContaining({
                        href: `/orders/${ORDER}`,
                        orderId: ORDER,
                        orderCode: "RO-1",
                        status: to,
                    }),
                },
            ]);
        },
    );

    it("sends nothing when the action is refused or lost to another request", async () => {
        const refused = orders("pending");
        await expect(refused.service.act(user(BUYER), ORDER, "receive")).rejects.toMatchObject({ status: 409 });
        const lost = orders("pending");
        lost.prisma.order.updateMany.mockResolvedValue({ count: 0 });
        await expect(lost.service.act(user(SELLER), ORDER, "confirm")).rejects.toMatchObject({ status: 409 });
        expect(refused.notes.table.create).not.toHaveBeenCalled();
        expect(lost.notes.table.create).not.toHaveBeenCalled();
    });

    it("completes the action when the notification cannot be stored", async () => {
        const { service, prisma, notes } = orders("handed_over", true);
        await expect(service.act(user(BUYER), ORDER, "receive")).resolves.toMatchObject({ id: ORDER });
        expect(notes.table.create).toHaveBeenCalledTimes(1);
        expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: PRODUCT }, data: { status: "sold" } });
    });

    it.each(["completed", "cancelled"] as const)(
        "tells both parties when a dispute ends as %s, even if storing fails",
        async (outcome) => {
            for (const broken of [false, true]) {
                const { service, notes } = orders("disputed", broken);
                await expect(
                    service.resolveDispute(ADMIN, REPORT, { outcome, note: "ok" }),
                ).resolves.toEqual({ reportId: REPORT, orderId: ORDER, status: outcome });
                expect(notes.sent().map((row) => row.userId)).toEqual([BUYER, SELLER]);
                expect(notes.sent()[0].payload).toMatchObject({ status: outcome });
            }
        },
    );
});

function reviews(broken = false) {
    const prisma: any = {
        order: { findFirst: fn({ id: ORDER, status: "completed", buyerId: BUYER, sellerId: SELLER }) },
        review: {
            create: fn({
                id: REVIEW,
                orderId: ORDER,
                reviewerId: BUYER,
                revieweeId: SELLER,
                rating: 4,
                comment: "ổn",
                createdAt: new Date(),
            }),
        },
    };
    const notes = center(broken);
    const service = new ReviewsService(prisma, { assertAllowed: fn() } as never, notes.service);
    return { prisma, notes, service };
}

describe("review notifications", () => {
    const input = { rating: 4, comment: "ổn" };

    it("tells the reviewed party", async () => {
        const { service, notes } = reviews();
        await service.create(user(BUYER), ORDER, input);
        expect(notes.sent()).toEqual([
            {
                userId: SELLER,
                type: "review_received",
                payload: expect.objectContaining({ href: `/sellers/${SELLER}`, orderId: ORDER, rating: 4 }),
            },
        ]);
    });

    it("keeps the review when the notification cannot be stored", async () => {
        const { service } = reviews(true);
        await expect(service.create(user(BUYER), ORDER, input)).resolves.toMatchObject({ id: REVIEW });
    });

    it("sends nothing for a duplicate review", async () => {
        const { service, prisma, notes } = reviews();
        prisma.review.create.mockRejectedValue({ code: "P2002" });
        await expect(service.create(user(BUYER), ORDER, input)).rejects.toMatchObject({ status: 409 });
        expect(notes.table.create).not.toHaveBeenCalled();
    });
});

function moderation(broken = false, status = "published", reasonCode = "spam") {
    const prisma: any = {
        $queryRaw: fn([]),
        report: {
            findUnique: fn({
                reasonCode,
                orderId: reasonCode === "order_dispute" ? ORDER : null,
                reporterId: BUYER,
                productId: PRODUCT,
                product: { sellerId: SELLER, title: "Máy ảnh" },
            }),
            updateMany: fn({ count: 1 }),
        },
        product: {
            findUnique: fn({ status, sellerId: SELLER, title: "Máy ảnh", moderationLockedAt: new Date() }),
            update: fn({}),
        },
        auditLog: { create: fn({}) },
    };
    prisma.$transaction = (work: any) => work(prisma);
    const notes = center(broken);
    const service = new ModerationService(prisma, {} as never, notes.service);
    return { prisma, notes, service };
}

describe("moderation notifications", () => {
    const resolve = (hideProduct: boolean) => ({ decision: "resolved" as const, note: "ghi chú nội bộ", hideProduct });

    it("tells only the reporter when the listing is left alone", async () => {
        const { service, notes } = moderation();
        await service.resolve(ADMIN, REPORT, resolve(false));
        expect(notes.sent().map((row) => [row.userId, row.type])).toEqual([[BUYER, "moderation"]]);
    });

    it.each([
        ["published", "Tin đăng của bạn đã bị ẩn"],
        ["sold", "Tin đăng của bạn đã bị khóa"],
    ])("tells the seller of a %s listing without internal details", async (status, title) => {
        const { service, notes } = moderation(false, status);
        await service.resolve(ADMIN, REPORT, resolve(true));
        const toSeller = notes.sent().filter((row) => row.userId === SELLER);
        expect(toSeller.map((row) => row.payload.title)).toEqual([title]);
        const text = JSON.stringify(toSeller);
        expect(text).not.toContain("ghi chú nội bộ");
        expect(text).not.toContain(BUYER);
    });

    it("sends nothing for an order dispute report, which has its own route", async () => {
        const { service, notes } = moderation(false, "published", "order_dispute");
        await expect(service.resolve(ADMIN, REPORT, resolve(true))).rejects.toMatchObject({ status: 409 });
        expect(notes.table.create).not.toHaveBeenCalled();
    });

    it("tells the seller about an unlock once", async () => {
        const { service, prisma, notes } = moderation(false, "hidden");
        await service.unlockProduct(ADMIN, PRODUCT);
        prisma.product.findUnique.mockResolvedValue({ status: "hidden", sellerId: SELLER, title: "Máy ảnh", moderationLockedAt: null });
        await service.unlockProduct(ADMIN, PRODUCT);
        expect(notes.sent().map((row) => row.userId)).toEqual([SELLER]);
    });

    it("keeps the decision and the unlock when storing fails", async () => {
        const { service } = moderation(true);
        await expect(service.resolve(ADMIN, REPORT, resolve(true))).resolves.toMatchObject({ productHidden: true });
        await expect(service.unlockProduct(ADMIN, PRODUCT)).resolves.toMatchObject({ moderationLockedAt: null });
    });
});

/** A listing that is public, saved by one fan and matched by one saved search. */
function alerting(broken = false) {
    const listing = {
        id: PRODUCT,
        sellerId: SELLER,
        slug: "may-anh-44444444",
        title: "Máy ảnh",
        description: "còn tốt",
        category: { name: "Máy ảnh" },
        condition: "used",
        price: 800,
        location: "Huế",
    };
    const prisma: any = {
        product: { findFirst: fn(listing) },
        favorite: { findMany: fn([{ userId: BUYER }]) },
        savedSearch: {
            findMany: fn([
                { id: "s1", userId: BUYER, name: "a", filters: { q: "may anh" } },
                { id: "s2", userId: BUYER, name: "b", filters: { maxPrice: 900 } },
                { id: "s3", userId: ADMIN, name: "c", filters: { minPrice: 900 } },
            ]),
            updateMany: fn({ count: 2 }),
        },
    };
    const notes = center(broken);
    const alerts = new ListingAlertsService(prisma, notes.service, new SavedSearchesService(prisma));
    const sent = () => notes.table.createMany.mock.calls.flatMap((call) => call[0].data);
    return { prisma, notes, alerts, sent };
}

describe("saved search and price drop notifications", () => {
    it("notifies each matching owner once and never searches the seller's own", async () => {
        const { alerts, prisma, sent } = alerting();
        await alerts.listingApproved(PRODUCT);
        expect(prisma.savedSearch.findMany.mock.calls[0][0].where).toEqual({
            alertEnabled: true,
            userId: { not: SELLER },
        });
        expect(sent()).toEqual([
            {
                userId: BUYER,
                type: "saved_search_match",
                payload: expect.objectContaining({ href: "/products/may-anh-44444444", productId: PRODUCT }),
            },
        ]);
    });

    it("reports both prices to the people who saved the listing", async () => {
        const { alerts, prisma, sent } = alerting();
        await alerts.priceDropped(PRODUCT, 1000, 800);
        expect(prisma.favorite.findMany.mock.calls[0][0].where).toEqual({
            productId: PRODUCT,
            userId: { not: SELLER },
        });
        expect(sent()).toEqual([
            {
                userId: BUYER,
                type: "price_drop",
                payload: expect.objectContaining({ oldPrice: 1000, newPrice: 800 }),
            },
        ]);
    });

    it("keeps a price change when the alert cannot be stored", async () => {
        const { alerts, prisma, notes } = alerting(true);
        const tx: any = {
            $queryRaw: fn([]),
            product: {
                findFirst: fn({ id: PRODUCT, status: "published", reviewStatus: "approved", price: 1000, moderationLockedAt: null }),
                update: fn({}),
            },
            productPriceChange: { findMany: fn([]), create: fn({}) },
        };
        prisma.$transaction = (work: any) => work(tx);
        const listings = new ListingManagementService(prisma, alerts);
        await expect(listings.changePrice(PRODUCT, SELLER, 800)).resolves.toMatchObject({ price: 800, previousPrice: 1000 });
        expect(notes.table.createMany).toHaveBeenCalledTimes(1);
    });
});

function reviewQueue(earlierPrice: number | null, broken = false) {
    const prisma: any = {
        $queryRaw: fn([]),
        productReview: {
            findUnique: fn({ id: REVIEW, productId: PRODUCT, revision: 2, status: "pending" }),
            findFirst: fn(earlierPrice === null ? null : { snapshot: { price: earlierPrice }, reviewedAt: new Date() }),
            update: fn({ id: REVIEW }),
        },
        product: {
            findUnique: fn({
                id: PRODUCT,
                sellerId: SELLER,
                title: "Máy ảnh",
                price: 800,
                revision: 2,
                status: "hidden",
                reviewStatus: "pending",
                deletedAt: null,
                moderationLockedAt: null,
            }),
            update: fn({}),
        },
        productPriceChange: { findFirst: fn(null) },
    };
    prisma.$transaction = (work: any) => work(prisma);
    const notes = center(broken);
    const alerts = { listingApproved: fn(), priceDropped: fn() };
    const service = new ProductReviewService(
        prisma,
        {} as never,
        { notifyReview: fn() } as never,
        notes.service,
        alerts as never,
    );
    return { prisma, notes, alerts, service };
}

describe("listing review notifications", () => {
    it("tells the seller about an approval and announces a first approval", async () => {
        const { service, notes, alerts } = reviewQueue(null);
        await service.decide(REVIEW, 2, "approve", undefined, ADMIN);
        expect(notes.sent()).toEqual([
            {
                userId: SELLER,
                type: "moderation",
                payload: expect.objectContaining({ title: "Tin đăng đã được duyệt", productId: PRODUCT }),
            },
        ]);
        expect(alerts.listingApproved).toHaveBeenCalledWith(PRODUCT);
        expect(alerts.priceDropped).not.toHaveBeenCalled();
    });

    it("tells the seller why a listing was rejected, and nobody else", async () => {
        const { service, notes, alerts } = reviewQueue(null);
        await service.decide(REVIEW, 2, "reject", " Ảnh mờ ", ADMIN);
        expect(notes.sent().map((row) => row.userId)).toEqual([SELLER]);
        expect(notes.sent()[0].payload.body).toContain("Ảnh mờ");
        expect(alerts.listingApproved).not.toHaveBeenCalled();
    });

    it("announces a lower price after a new approval", async () => {
        const { service, alerts } = reviewQueue(1000);
        await service.decide(REVIEW, 2, "approve", undefined, ADMIN);
        expect(alerts.priceDropped).toHaveBeenCalledWith(PRODUCT, 1000, 800);
        expect(alerts.listingApproved).not.toHaveBeenCalled();
    });

    it("keeps the decision when the notification cannot be stored", async () => {
        const { service } = reviewQueue(null, true);
        await expect(service.decide(REVIEW, 2, "approve", undefined, ADMIN)).resolves.toMatchObject({ id: REVIEW });
    });

    it("sends nothing when the decision does not commit", async () => {
        const { service, prisma, notes, alerts } = reviewQueue(null);
        prisma.productReview.update.mockRejectedValue(new Error("write failed"));
        await expect(service.decide(REVIEW, 2, "approve", undefined, ADMIN)).rejects.toThrow("write failed");
        expect(notes.table.create).not.toHaveBeenCalled();
        expect(alerts.listingApproved).not.toHaveBeenCalled();
    });
});
