import { BadRequestException } from "@nestjs/common";
import { catalogQuerySchema, decodeCatalogCursor } from "../../../src/dtos/product-catalog.dto";
import { productSummarySelect } from "../../../src/models/product-catalog.model";
import { ProductsService } from "../../../src/services/products.service";
import type { PrismaService } from "../../../src/prisma/prisma.service";
import type { ProductStorageService } from "../../../src/storage/product-storage.service";
import type { ProductPhotoService } from "../../../src/inspection/product-photo.service";

const row = (index: number) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    title: "Laptop", price: 100, condition: "Dùng tốt", location: "HCM",
    status: "published", reviewStatus: "approved", publishedAt: new Date("2026-01-01T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"), category: { name: "Laptop" },
    seller: { id: "00000000-0000-4000-8000-000000000099", displayName: "Seller" },
    images: [{ id: "00000000-0000-4000-8000-000000000098" }], _count: { images: 6 },
});
describe("product catalog projection and cursor", () => {
    const findMany = jest.fn();
    const service = new ProductsService({ product: { findMany } } as unknown as PrismaService, {} as ProductStorageService, {} as ProductPhotoService);
    beforeEach(() => findMany.mockReset());
    it.each([{ limit: "0" }, { limit: "51" }, { limit: ["1", "2"] }, { maxPrice: "1e4" }, { sort: "random" }, { extra: "1" }, { category: "unknown" }])("rejects invalid query %j", input => {
        expect(catalogQuerySchema.safeParse(input).success).toBe(false);
    });
    it("fetches only bounded card fields and emits a scoped continuation", async () => {
        findMany.mockResolvedValue([row(3), row(2), row(1)]);
        const query = catalogQuerySchema.parse({ limit: "2", search: "50%_" });
        const result = await service.catalog(query);
        expect(result.items).toHaveLength(2);
        expect(findMany).toHaveBeenCalledTimes(1);
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3, select: productSummarySelect, where: expect.objectContaining({ status: "published", title: { contains: "50\\%\\_", mode: "insensitive" } }) }));
        expect(productSummarySelect).not.toHaveProperty("description");
        expect(productSummarySelect).not.toHaveProperty("reviews");
        expect(productSummarySelect.images).toMatchObject({ take: 1, select: { id: true } });
        expect(result.items[0]).not.toHaveProperty("createdAt");
        expect(result.items[0]).not.toHaveProperty("knownDefects");
        expect(result.items[0].image?.url).toBe(`/api/product-images/${row(1).images[0].id}`);
        const cursor = decodeCatalogCursor({ ...query, cursor: result.nextCursor! });
        expect(cursor?.id).toBe(row(2).id);
        expect(() => decodeCatalogCursor({ ...query, sort: "price_asc", cursor: result.nextCursor! })).toThrow(BadRequestException);
        expect(() => decodeCatalogCursor({ ...query, cursor: result.nextCursor! }, "other-user")).toThrow(BadRequestException);
    });
    it.each(["new", "price_asc", "price_desc"] as const)("seeks with a stable tie-breaker for %s", async sort => {
        const query = catalogQuerySchema.parse({ limit: "1", sort });
        findMany.mockResolvedValueOnce([row(3), row(2)]).mockResolvedValueOnce([]);
        const first = await service.catalog(query);
        expect(await service.catalog({ ...query, cursor: first.nextCursor! })).toEqual({ items: [], nextCursor: null });
        const next = findMany.mock.calls[1][0];
        expect(next.orderBy[1]).toEqual({ id: "desc" });
        expect(next.where.AND[0].OR[1]).toMatchObject({ id: { lt: row(3).id } });
        if (sort !== "new") expect(next.where.AND[0].OR[0]).toEqual({ price: sort === "price_asc" ? { gt: 100 } : { lt: 100 } });
    });
    it("restricts owner summaries and their image URLs", async () => {
        findMany.mockResolvedValue([row(1)]);
        const result = await service.catalog(catalogQuerySchema.parse({}), row(1).seller.id);
        expect(findMany.mock.calls[0][0].where).toEqual({ sellerId: row(1).seller.id, deletedAt: null });
        expect(result.items[0].image?.url).toBe(`/api/products/mine/${row(1).id}/images/${row(1).images[0].id}`);
    });
    it.each(["bad!", Buffer.from("{}").toString("base64url")])("rejects malformed cursor before querying", async cursor => {
        await expect(service.catalog(catalogQuerySchema.parse({ cursor }))).rejects.toBeInstanceOf(BadRequestException);
        expect(findMany).not.toHaveBeenCalled();
    });
});
