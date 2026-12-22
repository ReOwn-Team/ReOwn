import { z } from "zod";

/** Seller-side listing management rules (one place so tests and UI copy agree). */
export const BUMP_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const RENEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RENEW_EXTENSION_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_SAVED_SEARCHES = 20;

export const changePriceSchema = z
    .object({ price: z.number().int().min(1).max(1000000000) })
    .strict();

export const similarQuerySchema = z
    .object({ limit: z.coerce.number().int().min(1).max(12).default(8) })
    .strict();

const list = (max: number) => z.array(z.string().trim().min(1).max(100)).max(max);

/** Filters a saved search can hold: the browse filters minus paging and sort. */
export const savedSearchFiltersSchema = z
    .object({
        q: z.string().trim().max(100).optional(),
        category: list(8).optional(),
        condition: list(6).optional(),
        minPrice: z.number().int().min(0).max(1000000000).optional(),
        maxPrice: z.number().int().min(0).max(1000000000).optional(),
        location: z.string().trim().max(100).optional(),
    })
    .strict()
    .refine(
        (v) =>
            v.minPrice === undefined ||
            v.maxPrice === undefined ||
            v.minPrice <= v.maxPrice,
        { message: "minPrice must not exceed maxPrice", path: ["minPrice"] },
    )
    .refine((v) => Object.values(v).some((x) => x !== undefined && x !== ""), {
        message: "At least one filter is required",
    });
export type SavedSearchFilters = z.infer<typeof savedSearchFiltersSchema>;

export const savedSearchCreateSchema = z
    .object({
        name: z.string().trim().min(1).max(100),
        filters: savedSearchFiltersSchema,
        alertEnabled: z.boolean().default(false),
    })
    .strict();

export const savedSearchUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(100).optional(),
        filters: savedSearchFiltersSchema.optional(),
        alertEnabled: z.boolean().optional(),
    })
    .strict()
    .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

