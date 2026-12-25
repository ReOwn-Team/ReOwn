import { z } from "zod";

export const PRODUCT_SORTS = [
    "new",
    "price_asc",
    "price_desc",
    "relevance",
] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

const csv = (max: number) =>
    z
        .string()
        .trim()
        .max(300)
        .transform((value) =>
            value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
        )
        .pipe(z.array(z.string().max(100)).max(max));

/** Query string of GET /products. Comma-separated lists for category and condition. */
export const productListQuerySchema = z
    .object({
        cursor: z.string().trim().min(1).max(400).optional(),
        limit: z.coerce.number().int().min(1).max(48).default(24),
        q: z.string().trim().max(100).optional(),
        category: csv(8).optional(),
        condition: csv(6).optional(),
        minPrice: z.coerce.number().int().min(0).max(1000000000).optional(),
        maxPrice: z.coerce.number().int().min(0).max(1000000000).optional(),
        location: z.string().trim().max(100).optional(),
        sellerId: z.string().uuid().optional(),
        sort: z.enum(PRODUCT_SORTS).optional(),
    })
    .strict()
    .refine(
        (v) =>
            v.minPrice === undefined ||
            v.maxPrice === undefined ||
            v.minPrice <= v.maxPrice,
        { message: "minPrice must not exceed maxPrice", path: ["minPrice"] },
    );
export type ProductListQuery = z.output<typeof productListQuerySchema>;
