import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { Logger } from "@nestjs/common";
import type { Request } from "express";
import { ListingExpiryJob } from "../../../src/maintenance/listing-expiry.job";
import { ListingAlertsService } from "../../../src/notifications/listing-alerts.service";
import { ListingManagementService } from "../../../src/services/listing-management.service";
import { ProductsService } from "../../../src/services/products.service";
import { listingExpiryDays } from "../../../src/services/listing-policy";
import { viewerKey } from "../../../src/controllers/products.controller";
import type { PrismaService } from "../../../src/prisma/prisma.service";

const seller = "11111111-1111-4111-8111-111111111111";
const id = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-12-26T10:00:00Z");
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
const fn = (value?: unknown) =>
    jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue(value);

function listing(row: Record<string, unknown> = {}) {
    const base = {
        id,
        status: "published",
        reviewStatus: "approved",
        price: 1000,
        viewCount: 0,
        bumpedAt: null,
        expiresAt: null,
        publishedAt: days(-10),
        soldAt: null,
        moderationLockedAt: null,
        category: { name: "Laptop" },
        seller: { id: seller, displayName: "S" },
        images: [],
        reviews: [],
        updatedAt: now,
        ...row,
    };
    const tx = {
        $queryRaw: fn([]),
        product: { findFirst: fn(base), update: fn(base) },
        productPriceChange: { create: fn({}), findMany: fn([]) },
        favorite: { count: fn(0) },
    };
    const prisma = {
        ...tx,
        $transaction: async (work: (t: typeof tx) => unknown) => work(tx),
    } as unknown as PrismaService;
    const alerts = { priceDropped: fn() };
    return {
        tx,
        alerts,
        management: new ListingManagementService(
            prisma,
            alerts as unknown as ListingAlertsService,
        ),
        products: new ProductsService(prisma, {} as never, {} as never),
    };
}

const locked = {
    response: expect.objectContaining({ error: "LISTING_LOCKED" }),
    status: 409,
};

describe("locked listings", () => {
    it("refuses every seller action that would show, sell or reprice it", async () => {
        const { tx, management, products } = listing({
            status: "hidden",
            moderationLockedAt: days(-1),
        });
        for (const call of [
            () => products.status(id, seller, "published"),
            () => products.status(id, seller, "sold"),
            () => management.bump(id, seller, now),
            () => management.renew(id, seller, now),
            () => management.markSold(id, seller, now),
            () => management.changePrice(id, seller, 500, now),
        ])
            await expect(call()).rejects.toMatchObject(locked);
        expect(tx.product.update).not.toHaveBeenCalled();
        await products.status(id, seller, "hidden");
        expect(tx.product.update).toHaveBeenCalledTimes(1);
    });

    it("reports no available action in stats", async () => {
        const { management } = listing({ moderationLockedAt: days(-1) });
        expect(await management.stats(id, seller, now)).toMatchObject({
            canBump: false,
            canRenew: false,
        });
    });
});

describe("expired listings", () => {
    const expired = { status: "hidden", expiresAt: days(-1) };

    it("shows a lapsed listing again when it is renewed", async () => {
        const { tx, management } = listing(expired);
        expect((await management.stats(id, seller, now)).canRenew).toBe(true);
        await management.renew(id, seller, now);
        expect(tx.product.update).toHaveBeenCalledWith({
            where: { id },
            data: { expiresAt: days(30), status: "published" },
        });
    });

    it("does not let renewal publish a listing that was hidden before expiry", async () => {
        const { management } = listing({ status: "hidden", expiresAt: days(3) });
        await expect(management.renew(id, seller, now)).rejects.toMatchObject({
            status: 409,
        });
    });

    it("starts a new period when the seller republishes it", async () => {
        const { tx, products } = listing({ ...expired, expiresAt: new Date(0) });
        await products.status(id, seller, "published");
        const { data } = tx.product.update.mock.calls[0][0];
        expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });
});

describe("price drop alerts", () => {
    it("alerts once, then stays quiet for a day", async () => {
        const first = listing();
        await first.management.changePrice(id, seller, 800, now);
        expect(first.alerts.priceDropped).toHaveBeenCalledWith(id, 1000, 800);
        expect(first.tx.productPriceChange.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { productId: { in: [id] }, changedAt: { gt: days(-1) } },
            }),
        );

        const again = listing();
        again.tx.productPriceChange.findMany.mockResolvedValue([
            { productId: id, oldPrice: 1200, newPrice: 1000, changedAt: now },
        ]);
        await again.management.changePrice(id, seller, 900, now);
        expect(again.alerts.priceDropped).not.toHaveBeenCalled();

        const raise = listing();
        await raise.management.changePrice(id, seller, 1100, now);
        expect(raise.alerts.priceDropped).not.toHaveBeenCalled();
    });
});

describe("ListingExpiryJob", () => {
    afterEach(() => {
        delete process.env.LISTING_EXPIRY_DAYS;
    });

    function job(started: boolean, due: Array<{ id: string }> = [], hidden = 1) {
        const prisma = {
            auditLog: { findFirst: fn(started ? { id: "a" } : null), create: fn({}) },
            product: { updateMany: fn({ count: hidden }), findMany: fn(due) },
            $transaction: async (work: (t: unknown) => unknown) => work(prisma),
        };
        return { prisma, job: new ListingExpiryJob(prisma as unknown as PrismaService) };
    }

    it("gives existing listings a full period on the first run", async () => {
        const { prisma, job: j } = job(false);
        await j.run(now);
        expect(prisma.product.updateMany.mock.calls[0][0]).toEqual({
            where: {
                status: "published",
                deletedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { lt: days(60) } }],
            },
            data: { expiresAt: days(60) },
        });
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ action: "system.listing_expiry.enabled" }),
        });
    });

    it("hides lapsed listings without an open order and records each one", async () => {
        const { prisma, job: j } = job(true, [{ id }]);
        await j.run(now);
        expect(prisma.product.updateMany).toHaveBeenLastCalledWith({
            where: {
                id,
                status: "published",
                deletedAt: null,
                amount: { gt: 0 },
                expiresAt: { lte: now },
            },
            data: { status: "hidden" },
        });
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ action: "listing.expired", entityId: id }),
        });
    });

    it("keeps going after one listing fails", async () => {
        const { prisma, job: j } = job(true, [{ id: "bad" }, { id }]);
        prisma.product.updateMany
            .mockResolvedValueOnce({ count: 0 })
            .mockRejectedValueOnce(new Error("bad row"));
        const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
        try {
            await j.run(now);
            expect(prisma.auditLog.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ entityId: id }),
            });
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });

    it("records nothing when a renewal got there first", async () => {
        const { prisma, job: j } = job(true, [{ id }], 0);
        await j.run(now);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it("is configurable and can be switched off", async () => {
        expect(listingExpiryDays(undefined)).toBe(60);
        expect(listingExpiryDays("90")).toBe(90);
        expect(listingExpiryDays("x")).toBe(60);
        process.env.LISTING_EXPIRY_DAYS = "0";
        const { prisma, job: j } = job(false);
        await j.run(now);
        expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });
});

describe("ListingAlertsService", () => {
    function make(product: unknown) {
        const prisma = {
            product: { findFirst: fn(product) },
            favorite: { findMany: fn([{ userId: "fan" }]) },
        };
        const notifications = { notifyMany: fn() };
        const searches = { matchNewListing: fn([{ userId: "watcher" }]) };
        return {
            notifications,
            searches,
            alerts: new ListingAlertsService(
                prisma as unknown as PrismaService,
                notifications as never,
                searches as never,
            ),
        };
    }
    const product = {
        sellerId: seller,
        slug: "tin-33333333",
        title: "Tin",
        description: "d",
        category: { name: "Laptop" },
        condition: "c",
        price: 5,
        location: "Huế",
    };

    it("tells matching saved searches about a visible listing", async () => {
        const { alerts, notifications, searches } = make(product);
        await alerts.listingApproved(id);
        expect(searches.matchNewListing).toHaveBeenCalledWith(
            expect.objectContaining({ sellerId: seller, category: "Laptop" }),
        );
        expect(notifications.notifyMany).toHaveBeenCalledWith(
            ["watcher"],
            "saved_search_match",
            expect.objectContaining({ href: "/products/tin-33333333" }),
        );
    });

    it("stays silent for hidden listings and swallows failures", async () => {
        const hidden = make(null);
        await hidden.alerts.priceDropped(id, 10, 5);
        expect(hidden.notifications.notifyMany).not.toHaveBeenCalled();
        const broken = make(product);
        broken.searches.matchNewListing.mockRejectedValue(new Error("db"));
        await expect(broken.alerts.listingApproved(id)).resolves.toBeUndefined();
    });
});

describe("viewerKey", () => {
    const request = (ip: string) =>
        ({ ip, get: () => undefined }) as unknown as Request;

    it("has no fixed secret and separates viewers", () => {
        const previous = { ...process.env };
        try {
            process.env.VIEW_HASH_SECRET = "";
            process.env.JWT_SECRET = "first";
            const one = viewerKey(request("10.0.0.1"), now);
            expect(viewerKey(request("10.0.0.1"), now)).toBe(one);
            expect(viewerKey(request("10.0.0.2"), now)).not.toBe(one);
            process.env.JWT_SECRET = "second";
            expect(viewerKey(request("10.0.0.1"), now)).not.toBe(one);
        } finally {
            process.env = previous;
        }
    });
});
