import { describe, expect, it, jest } from "@jest/globals";
import { NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { FavoritesService } from "../../../src/services/favorites.service";
import type { PrismaService } from "../../../src/prisma/prisma.service";

const alice = "11111111-1111-4111-8111-111111111111";
const product = "33333333-3333-4333-8333-333333333333";

function setup() {
    const favorite = {
        findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
        findFirst: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
        findUnique: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
        count: jest.fn<(args: unknown) => Promise<number>>().mockResolvedValue(0),
        createMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 1 }),
    };
    const productModel = {
        findFirst: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ id: product }),
    };
    const $queryRaw = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([]);
    const $transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn({ favorite, $queryRaw });
    const service = new FavoritesService({ favorite, product: productModel, $transaction } as unknown as PrismaService);
    return { favorite, productModel, service, $queryRaw };
}

describe("FavoritesService", () => {
    it("scopes every read and delete by the authenticated user", async () => {
        const { favorite, service } = setup();
        await service.ids(alice);
        await service.list(alice, {});
        await service.remove(alice, product);
        expect(favorite.findMany.mock.calls[0][0]).toMatchObject({ where: { userId: alice } });
        expect(favorite.findMany.mock.calls[1][0]).toMatchObject({ where: { userId: alice } });
        expect(favorite.deleteMany).toHaveBeenCalledWith({ where: { userId: alice, productId: product } });
    });

    it("rejects a paging cursor that belongs to someone else", async () => {
        const { favorite, service } = setup();
        const cursor = "44444444-4444-4444-8444-444444444444";
        await expect(service.list(alice, { cursor })).rejects.toBeInstanceOf(NotFoundException);
        expect(favorite.findFirst).toHaveBeenCalledWith({ where: { id: cursor, userId: alice }, select: { id: true } });
        expect(favorite.findMany).not.toHaveBeenCalled();
    });

    it("saves a published listing once and is idempotent", async () => {
        const { favorite, service } = setup();
        await expect(service.save(alice, product)).resolves.toEqual({ productId: product, saved: true });
        expect(favorite.createMany).toHaveBeenCalledWith({ data: [{ userId: alice, productId: product }], skipDuplicates: true });
        favorite.findUnique.mockResolvedValueOnce({ id: "x" });
        favorite.createMany.mockClear();
        await service.save(alice, product);
        expect(favorite.createMany).not.toHaveBeenCalled();
    });

    it("refuses to save a missing or unpublished listing and enforces the cap", async () => {
        const { favorite, productModel, service } = setup();
        productModel.findFirst.mockResolvedValueOnce(null);
        await expect(service.save(alice, product)).rejects.toBeInstanceOf(NotFoundException);
        favorite.count.mockResolvedValueOnce(500);
        await expect(service.save(alice, product)).rejects.toBeInstanceOf(UnprocessableEntityException);
        expect(favorite.createMany).not.toHaveBeenCalled();
    });

    it("counts and inserts under the user's row lock", async () => {
        const { favorite, service, $queryRaw } = setup();
        await service.save(alice, product);
        expect($queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            favorite.count.mock.invocationCallOrder[0],
        );
    });

    it("pages with a next cursor only when more rows exist", async () => {
        const { favorite, service } = setup();
        const row = (id: string) => ({
            id,
            createdAt: new Date(0),
            product: {
                id: product, title: "t", category: { name: "Laptop" }, description: "d", price: 1,
                condition: "x", knownDefects: null, location: "l", fulfillmentMethods: ["meetup"],
                status: "published", reviewStatus: "approved", revision: 1,
                seller: { id: alice, displayName: "A" }, publishedAt: null, updatedAt: new Date(0),
                images: [{ id: "i1", mimeType: "image/webp", sizeBytes: 5 }],
            },
        });
        favorite.findMany.mockResolvedValueOnce([row("a"), row("b"), row("c")]);
        const page = await service.list(alice, { limit: 2 });
        expect(page.items.map((i) => i.id)).toEqual(["a", "b"]);
        expect(page.nextCursor).toBe("b");
        expect(page.items[0].product.images[0].url).toBe("/api/product-images/i1");
        favorite.findMany.mockResolvedValueOnce([row("a")]);
        expect((await service.list(alice, { limit: 2 })).nextCursor).toBeNull();
    });
});
