import { NotFoundException } from "@nestjs/common";
import { ProductsService } from "../../../src/services/products.service";
import type { PrismaService } from "../../../src/prisma/prisma.service";
import type { ProductStorageService } from "../../../src/storage/product-storage.service";
import type { ProductPhotoService } from "../../../src/inspection/product-photo.service";

const ids = [0, 1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const row = (n: number, extra: object = {}) => ({
    id: ids[n],
    slug: `tin-${n}-0000000${n}`,
    viewCount: 4,
    title: `Tin ${n}`,
    category: { name: "Laptop" },
    description: "mô tả",
    price: 1000 * (n + 1),
    condition: "Dùng tốt",
    knownDefects: null,
    location: "TP. Hồ Chí Minh",
    fulfillmentMethods: ["meetup"],
    status: "published",
    reviewStatus: "approved",
    revision: 1,
    reviews: [],
    seller: { id: ids[2], displayName: "An" },
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    images: [
        { id: `img-${n}`, mimeType: "image/webp", sizeBytes: 1 },
        { id: `img-${n}b`, mimeType: "image/webp", sizeBytes: 1 },
    ],
    ...extra,
});
function make(prisma: object) {
    return new ProductsService(
        prisma as PrismaService,
        {} as ProductStorageService,
        {} as ProductPhotoService,
    );
}

describe("ProductsService.catalog", () => {
    it("keeps SQL ordering, returns cards without descriptions and a next cursor", async () => {
        const date = new Date("2026-01-01T00:00:00Z");
        const prisma = {
            $queryRaw: jest.fn().mockResolvedValue([
                { id: ids[1], k: date },
                { id: ids[0], k: date },
                { id: ids[2], k: date },
            ]),
            product: {
                findMany: jest.fn().mockResolvedValue([row(0), row(1)]),
            },
        };
        const page = await make(prisma).catalog({ limit: 2 } as never);
        expect(page.items.map((i) => i.id)).toEqual([ids[1], ids[0]]);
        expect(page.items[0]).not.toHaveProperty("description");
        expect(page.items[0].images).toHaveLength(1);
        expect(page.items[0].imageCount).toBe(2);
        expect(page.nextCursor).toEqual(expect.any(String));
        expect(prisma.product.findMany.mock.calls[0][0].where.id.in).toEqual([
            ids[1],
            ids[0],
        ]);
    });
    it("has no next cursor on the last page and skips the lookup when empty", async () => {
        const prisma = {
            $queryRaw: jest.fn().mockResolvedValue([]),
            product: { findMany: jest.fn() },
        };
        const page = await make(prisma).catalog({ limit: 24 } as never);
        expect(page).toEqual({ items: [], nextCursor: null });
        expect(prisma.product.findMany).not.toHaveBeenCalled();
    });
});

describe("ProductsService.bySlug", () => {
    const stats = {
        count: jest.fn().mockResolvedValue(3),
    };
    it("returns the listing, counts a view and adds seller stats", async () => {
        const prisma = {
            product: { findFirst: jest.fn().mockResolvedValue(row(0)), ...stats },
            review: {
                aggregate: jest.fn().mockResolvedValue({
                    _avg: { rating: 4.66 },
                    _count: { _all: 3 },
                }),
            },
            user: {
                findUnique: jest
                    .fn()
                    .mockResolvedValue({ createdAt: new Date("2026-01-02T00:00:00Z") }),
            },
            $executeRaw: jest.fn().mockResolvedValue(1),
        };
        const result = await make(prisma).bySlug("tin-0-00000000");
        expect(prisma.$executeRaw).toHaveBeenCalled();
        expect(result.redirectTo).toBeNull();
        expect(result.product?.viewCount).toBe(5);
        expect(result.product?.seller).toMatchObject({
            activeListings: 3,
            ratingAverage: 4.7,
            ratingCount: 3,
            memberSince: "2026-01-02T00:00:00.000Z",
        });
        expect(prisma.review.aggregate.mock.calls[0][0].where).toEqual({
            revieweeId: expect.any(String),
            status: "visible",
        });
        expect(result.product?.rejectionReason).toBeNull();
    });
    it("redirects a stale slug to the current one", async () => {
        const prisma = {
            product: { findFirst: jest.fn().mockResolvedValue(null) },
            $queryRaw: jest.fn().mockResolvedValue([{ slug: "ten-moi-1a2b3c4d" }]),
        };
        await expect(
            make(prisma).bySlug("ten-cu-1a2b3c4d"),
        ).resolves.toEqual({ redirectTo: "ten-moi-1a2b3c4d", product: null });
    });
    it("404s when nothing matches, ambiguous short ids included", async () => {
        const prisma = {
            product: { findFirst: jest.fn().mockResolvedValue(null) },
            $queryRaw: jest
                .fn()
                .mockResolvedValue([{ slug: "a-1a2b3c4d" }, { slug: "b-1a2b3c4d" }]),
        };
        await expect(make(prisma).bySlug("x-1a2b3c4d")).rejects.toBeInstanceOf(
            NotFoundException,
        );
        await expect(make(prisma).bySlug("khong-co")).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});

describe("ProductsService.sellerProfile", () => {
    it("404s for missing sellers and reports verification, sales and reviews", async () => {
        const base = {
            product: { count: jest.fn().mockResolvedValue(2) },
            review: {
                aggregate: jest.fn().mockResolvedValue({
                    _avg: { rating: null },
                    _count: { _all: 0 },
                }),
                findMany: jest.fn().mockResolvedValue([]),
            },
        };
        const findUnique = jest
            .fn()
            .mockResolvedValue({ createdAt: new Date("2025-05-01T00:00:00Z") });
        await expect(
            make({ ...base, user: { findFirst: jest.fn().mockResolvedValue(null), findUnique } }).sellerProfile(ids[0]),
        ).rejects.toBeInstanceOf(NotFoundException);
        const profile = await make({
            ...base,
            user: {
                findFirst: jest.fn().mockResolvedValue({
                    id: ids[0],
                    displayName: "An",
                    kycStatus: 2,
                }),
                findUnique,
            },
        }).sellerProfile(ids[0]);
        expect(profile).toMatchObject({
            verified: true,
            memberSince: "2025-05-01T00:00:00.000Z",
            ratingReliable: false,
            badges: ["kyc_verified"],
            soldCount: 2,
            activeListings: 2,
            ratingAverage: null,
            reviews: [],
        });
    });
});
