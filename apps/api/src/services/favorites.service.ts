import {
    Injectable,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import {
    FAVORITES_PAGE_SIZE,
    MAX_FAVORITES_PER_USER,
    type FavoritesQuery,
} from "../dtos/favorite.dto";

/** Same public visibility rule as the product catalogue, plus sold items. */
const visibleProduct = {
    deletedAt: null,
    status: { in: ["published", "sold"] },
    reviewStatus: { in: ["approved", "not_required"] },
} satisfies Prisma.ProductWhereInput;

const productInclude = {
    category: { select: { name: true } },
    seller: { select: { id: true, displayName: true } },
    images: { orderBy: { sortOrder: "asc" as const } },
};
type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export function serializePublicProduct(row: ProductRow) {
    return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        category: row.category.name,
        description: row.description,
        price: row.price,
        condition: row.condition,
        knownDefects: row.knownDefects ?? "",
        location: row.location,
        fulfillmentMethods: row.fulfillmentMethods,
        status: row.status,
        reviewStatus: row.reviewStatus,
        revision: row.revision,
        rejectionReason: null,
        seller: row.seller,
        publishedAt: row.publishedAt?.toISOString() ?? null,
        updatedAt: row.updatedAt.toISOString(),
        images: row.images.map((image) => ({
            id: image.id,
            url: `/api/product-images/${image.id}`,
            mimeType: image.mimeType,
            sizeBytes: image.sizeBytes,
        })),
    };
}

/**
 * Every query is scoped by the authenticated `userId`; there is no endpoint
 * that takes another user's id, so a favorite cannot be read or removed across
 * accounts.
 */
@Injectable()
export class FavoritesService {
    constructor(private readonly prisma: PrismaService) {}

    /** All saved product ids (newest first) so any device can render hearts. */
    async ids(userId: string) {
        const rows = await this.prisma.favorite.findMany({
            where: { userId, product: visibleProduct },
            select: { productId: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: MAX_FAVORITES_PER_USER,
        });
        return { productIds: rows.map((row) => row.productId) };
    }

    async list(userId: string, query: FavoritesQuery) {
        const take = query.limit ?? FAVORITES_PAGE_SIZE;
        if (query.cursor) {
            // A cursor must belong to this user, otherwise it would leak ordering.
            const owned = await this.prisma.favorite.findFirst({
                where: { id: query.cursor, userId },
                select: { id: true },
            });
            if (!owned) throw new NotFoundException("Cursor not found");
        }
        const rows = await this.prisma.favorite.findMany({
            where: { userId, product: visibleProduct },
            include: { product: { include: productInclude } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        });
        const page = rows.slice(0, take);
        return {
            items: page.map((row) => ({
                id: row.id,
                createdAt: row.createdAt.toISOString(),
                product: serializePublicProduct(row.product),
            })),
            nextCursor:
                rows.length > take ? (page[page.length - 1]?.id ?? null) : null,
        };
    }

    /** Idempotent: saving an already-saved listing succeeds without a duplicate. */
    async save(userId: string, productId: string) {
        const product = await this.prisma.product.findFirst({
            where: { id: productId, ...visibleProduct, status: "published" },
            select: { id: true },
        });
        if (!product) throw new NotFoundException("Listing not found");
        const existing = await this.prisma.favorite.findUnique({
            where: { userId_productId: { userId, productId } },
            select: { id: true },
        });
        if (existing) return { productId, saved: true as const };
        await this.prisma.$transaction(async (tx) => {
            // Serializes one user's inserts so the limit holds.
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            const total = await tx.favorite.count({ where: { userId } });
            if (total >= MAX_FAVORITES_PER_USER)
                throw new UnprocessableEntityException(
                    `You can save at most ${MAX_FAVORITES_PER_USER} listings`,
                );
            await tx.favorite.createMany({
                data: [{ userId, productId }],
                skipDuplicates: true,
            });
        });
        return { productId, saved: true as const };
    }

    /** Idempotent and allowed for listings that are no longer visible. */
    async remove(userId: string, productId: string): Promise<void> {
        await this.prisma.favorite.deleteMany({ where: { userId, productId } });
    }
}
