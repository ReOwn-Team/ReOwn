import type { Prisma } from "../generated/prisma/client";

export const publishedProductWhere = {
    deletedAt: null,
    status: "published",
    reviewStatus: { in: ["approved", "not_required"] },
} satisfies Prisma.ProductWhereInput;

export const productSummarySelect = {
    id: true,
    title: true,
    price: true,
    condition: true,
    location: true,
    status: true,
    reviewStatus: true,
    publishedAt: true,
    createdAt: true,
    category: { select: { name: true } },
    seller: { select: { id: true, displayName: true } },
    images: {
        take: 1,
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true },
    },
    _count: { select: { images: true } },
} satisfies Prisma.ProductSelect;
export type ProductSummaryRow = Prisma.ProductGetPayload<{ select: typeof productSummarySelect }>;

export function productSummary(row: ProductSummaryRow, owner = false) {
    const image = row.images[0];
    return {
        id: row.id,
        title: row.title,
        price: row.price,
        condition: row.condition,
        location: row.location,
        category: row.category.name,
        seller: row.seller,
        status: row.status,
        reviewStatus: row.reviewStatus,
        publishedAt: row.publishedAt?.toISOString() ?? null,
        image: image ? {
            id: image.id,
            url: owner ? `/api/products/mine/${row.id}/images/${image.id}` : `/api/product-images/${image.id}`,
        } : null,
        imageCount: row._count.images,
    };
}
