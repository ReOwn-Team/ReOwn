import { describe, expect, it, jest } from "@jest/globals";
import {
    BadRequestException,
    ConflictException,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { ListingManagementService } from "../../../src/services/listing-management.service";
import {
    SavedSearchesService,
    matchesFilters,
} from "../../../src/services/saved-searches.service";
import { ProductsService } from "../../../src/services/products.service";
import {
    changePriceSchema,
    savedSearchCreateSchema,
} from "../../../src/dtos/listing-management.dto";
import type { PrismaService } from "../../../src/prisma/prisma.service";

const seller = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-12-22T10:00:00Z");
const hours = (n: number) => new Date(now.getTime() + n * 3600_000);

function setup(row: Record<string, unknown> | null) {
    const base = row && {
        id,
        status: "published",
        reviewStatus: "approved",
        price: 1000000,
        bumpedAt: null,
        expiresAt: null,
        publishedAt: hours(-100),
        moderationLockedAt: null,
        viewCount: 5,
        ...row,
    };
    const tx = {
        $queryRaw: jest.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue([]),
        product: {
            findFirst: jest.fn<(a: { where: { sellerId: string } }) => Promise<unknown>>().mockImplementation(async (a) => (a.where.sellerId === seller ? base : null)),
            update: jest.fn<(a: unknown) => Promise<unknown>>().mockResolvedValue({}),
        },
        productPriceChange: {
            create: jest.fn<(a: unknown) => Promise<unknown>>().mockResolvedValue({}),
            findMany: jest.fn<(a: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
        },
        favorite: { count: jest.fn<(a: unknown) => Promise<number>>().mockResolvedValue(3) },
    };
    const prisma = {
        ...tx,
        $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    return { tx, service: new ListingManagementService(prisma) };
}

describe("ListingManagementService", () => {
    it("bumps a live listing, moves publishedAt and starts the cooldown", async () => {
        const { tx, service } = setup({});
        const result = await service.bump(id, seller, now);
        expect(tx.product.update).toHaveBeenCalledWith({ where: { id }, data: { bumpedAt: now, publishedAt: now } });
        expect(result.nextBumpAt).toBe(hours(24).toISOString());
    });

    it("refuses a second bump inside the cooldown and allows it after", async () => {
        const { service } = setup({ bumpedAt: hours(-3) });
        await expect(service.bump(id, seller, now)).rejects.toBeInstanceOf(ConflictException);
        const ok = setup({ bumpedAt: hours(-25) });
        await expect(ok.service.bump(id, seller, now)).resolves.toMatchObject({ id });
    });

    it("refuses to bump hidden, sold or unapproved listings", async () => {
        for (const row of [{ status: "hidden" }, { status: "sold" }, { reviewStatus: "pending" }])
            await expect(setup(row).service.bump(id, seller, now)).rejects.toBeInstanceOf(ConflictException);
    });

    it("answers 404 for another seller's listing on every action", async () => {
        const { tx, service } = setup({});
        for (const call of [
            () => service.bump(id, other, now),
            () => service.renew(id, other, now),
            () => service.markSold(id, other, now),
            () => service.changePrice(id, other, 5),
            () => service.priceHistory(id, other),
            () => service.stats(id, other, now),
        ])
            await expect(call()).rejects.toBeInstanceOf(NotFoundException);
        expect(tx.product.update).not.toHaveBeenCalled();
        expect(tx.productPriceChange.create).not.toHaveBeenCalled();
    });

    it("renews only inside the 7 day window, extending by 30 days", async () => {
        const early = setup({ expiresAt: hours(24 * 20) });
        await expect(early.service.renew(id, seller, now)).rejects.toBeInstanceOf(ConflictException);
        const soon = setup({ expiresAt: hours(24 * 3) });
        const r = await soon.service.renew(id, seller, now);
        expect(r.expiresAt).toBe(hours(24 * 33).toISOString());
        const lapsed = setup({ expiresAt: hours(-5) });
        expect((await lapsed.service.renew(id, seller, now)).expiresAt).toBe(hours(24 * 30).toISOString());
        const never = setup({});
        await expect(never.service.renew(id, seller, now)).resolves.toBeDefined();
    });

    it("marks sold once and is idempotent", async () => {
        const { tx, service } = setup({});
        await service.markSold(id, seller, now);
        expect(tx.product.update).toHaveBeenCalledWith({ where: { id }, data: { status: "sold", soldAt: now } });
        const again = setup({ status: "sold" });
        await again.service.markSold(id, seller, now);
        expect(again.tx.product.update).not.toHaveBeenCalled();
    });

    it("changes price, keeps the history row, rejects no-op and sold", async () => {
        const { tx, service } = setup({});
        await expect(service.changePrice(id, seller, 900000)).resolves.toMatchObject({ previousPrice: 1000000, price: 900000 });
        expect(tx.productPriceChange.create).toHaveBeenCalledWith({ data: { productId: id, oldPrice: 1000000, newPrice: 900000 } });
        await expect(service.changePrice(id, seller, 1000000)).rejects.toBeInstanceOf(BadRequestException);
        await expect(setup({ status: "sold" }).service.changePrice(id, seller, 5)).rejects.toBeInstanceOf(ConflictException);
        expect(changePriceSchema.safeParse({ price: 0 }).success).toBe(false);
        expect(changePriceSchema.safeParse({ price: 1.5 }).success).toBe(false);
    });

    it("reports availability in stats", async () => {
        const { service } = setup({ bumpedAt: hours(-1), expiresAt: hours(24 * 2) });
        expect(await service.stats(id, seller, now)).toMatchObject({ viewCount: 5, favoriteCount: 3, canBump: false, canRenew: true });
    });

    it("lists only real price drops, newest per product", async () => {
        const { tx, service } = setup({});
        tx.productPriceChange.findMany.mockResolvedValue([
            { productId: "a", oldPrice: 10, newPrice: 8, changedAt: now },
            { productId: "a", oldPrice: 9, newPrice: 10, changedAt: hours(-1) },
            { productId: "b", oldPrice: 5, newPrice: 9, changedAt: now },
        ]);
        expect(await service.priceDropsSince(["a", "b"], hours(-48))).toEqual([{ productId: "a", oldPrice: 10, newPrice: 8, changedAt: now.toISOString() }]);
    });
});

describe("saved searches", () => {
    const product = { title: "Laptop Dell cũ", description: "Máy đẹp", category: "Laptop", condition: "Dùng tốt", price: 8000000, location: "Hà Nội" };
    it("matches accent-insensitively and honours every filter", () => {
        expect(matchesFilters({ q: "laptop dell" }, product)).toBe(true);
        expect(matchesFilters({ q: "may dep", location: "ha noi" }, product)).toBe(true);
        expect(matchesFilters({ category: ["Sách"] }, product)).toBe(false);
        expect(matchesFilters({ maxPrice: 5000000 }, product)).toBe(false);
        expect(matchesFilters({ minPrice: 5000000, maxPrice: 9000000, condition: ["Dùng tốt"] }, product)).toBe(true);
    });
    it("validates filters", () => {
        expect(savedSearchCreateSchema.safeParse({ name: "x", filters: {} }).success).toBe(false);
        expect(savedSearchCreateSchema.safeParse({ name: "x", filters: { minPrice: 5, maxPrice: 1 } }).success).toBe(false);
        expect(savedSearchCreateSchema.safeParse({ name: "x", filters: { q: "a", sort: "new" } }).success).toBe(false);
    });
    function make() {
        const savedSearch = {
            findMany: jest.fn<(a: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
            findFirst: jest.fn<(a: unknown) => Promise<unknown>>().mockResolvedValue(null),
            count: jest.fn<(a: unknown) => Promise<number>>().mockResolvedValue(0),
            create: jest.fn<(a: { data: object }) => Promise<unknown>>().mockImplementation(async (a) => ({ id, ...a.data, lastAlertAt: null, createdAt: now })),
            updateMany: jest.fn<(a: unknown) => Promise<{ count: number }>>().mockResolvedValue({ count: 0 }),
            deleteMany: jest.fn<(a: unknown) => Promise<{ count: number }>>().mockResolvedValue({ count: 0 }),
        };
        const $queryRaw = jest.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue([{ status: "active" }]);
        const tx = { savedSearch, $queryRaw };
        const prisma = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
        return { savedSearch, $queryRaw, service: new SavedSearchesService(prisma as unknown as PrismaService) };
    }
    it("scopes update and delete by user and 404s otherwise", async () => {
        const { savedSearch, service } = make();
        await expect(service.update(other, id, { name: "n" })).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.remove(other, id)).rejects.toBeInstanceOf(NotFoundException);
        expect(savedSearch.updateMany).toHaveBeenCalledWith({ where: { id, userId: other }, data: { name: "n" } });
        expect(savedSearch.deleteMany).toHaveBeenCalledWith({ where: { id, userId: other } });
        await service.list(seller);
        expect(savedSearch.findMany.mock.calls[0][0]).toMatchObject({ where: { userId: seller } });
    });
    it("caps saved searches per user", async () => {
        const { savedSearch, $queryRaw, service } = make();
        savedSearch.count.mockResolvedValue(20);
        await expect(service.create(seller, { name: "n", filters: { q: "a" }, alertEnabled: false })).rejects.toBeInstanceOf(UnprocessableEntityException);
        expect(savedSearch.create).not.toHaveBeenCalled();
        // The user row is locked before counting.
        expect($queryRaw.mock.invocationCallOrder[0]).toBeLessThan(savedSearch.count.mock.invocationCallOrder[0]);
    });
    it("refuses to save a search for an inactive account", async () => {
        const { savedSearch, $queryRaw, service } = make();
        $queryRaw.mockResolvedValue([{ status: "deleted" }]);
        await expect(service.create(seller, { name: "n", filters: { q: "a" }, alertEnabled: false })).rejects.toMatchObject({ status: 401 });
        expect(savedSearch.create).not.toHaveBeenCalled();
    });
    it("matchNewListing returns matching alert searches, skips bad filters and the seller", async () => {
        const { savedSearch, service } = make();
        savedSearch.findMany.mockResolvedValue([
            { id: "s1", userId: other, name: "Laptop", filters: { category: ["Laptop"] } },
            { id: "s2", userId: other, name: "Sách", filters: { category: ["Sách"] } },
            { id: "s3", userId: other, name: "bad", filters: { nope: 1 } },
        ]);
        savedSearch.updateMany.mockResolvedValue({ count: 1 });
        const hits = await service.matchNewListing({ ...product, sellerId: seller }, now);
        expect(hits).toEqual([{ searchId: "s1", userId: other, name: "Laptop" }]);
        expect(savedSearch.findMany.mock.calls[0][0]).toMatchObject({ where: { alertEnabled: true, userId: { not: seller } } });
        expect(savedSearch.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["s1"] } }, data: { lastAlertAt: now } });
    });
});

describe("ProductsService views and similar", () => {
    const row = { id, categoryId: "c", price: 100, viewCount: 1, slug: "x-33333333" };
    function make(inserted: number) {
        const prisma = {
            product: { findFirst: jest.fn<(a: unknown) => Promise<unknown>>().mockResolvedValue(null), findMany: jest.fn<(a: unknown) => Promise<unknown[]>>().mockResolvedValue([]), count: jest.fn<(a: unknown) => Promise<number>>().mockResolvedValue(0) },
            $executeRaw: jest.fn<(...a: unknown[]) => Promise<number>>().mockResolvedValueOnce(inserted).mockResolvedValue(1),
        };
        return { prisma, service: new ProductsService(prisma as unknown as PrismaService, {} as never, {} as never) };
    }
    it("counts a view once per viewer per day", async () => {
        const dup = make(0);
        const priv = dup.service as unknown as { countView: (id: string, k?: string) => Promise<boolean> };
        expect(await priv.countView(id, "hash")).toBe(false);
        expect(dup.prisma.$executeRaw).toHaveBeenCalledTimes(1);
        const first = make(1);
        expect(await (first.service as unknown as typeof priv).countView(id, "hash")).toBe(true);
        expect(first.prisma.$executeRaw).toHaveBeenCalledTimes(2);
    });
    it("similar excludes the listing itself, restricts to public same-category rows", async () => {
        const { prisma, service } = make(1);
        prisma.product.findFirst.mockResolvedValue(row);
        await service.similar(id, 4);
        expect(prisma.product.findMany.mock.calls[0][0]).toMatchObject({ where: { id: { not: id }, categoryId: "c", deletedAt: null, status: "published", price: { gte: 50, lte: 200 } } });
        prisma.product.findFirst.mockResolvedValue(null);
        await expect(service.similar(id)).rejects.toBeInstanceOf(NotFoundException);
    });
});
