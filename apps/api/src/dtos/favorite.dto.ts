import { z } from "zod";

export const MAX_FAVORITES_PER_USER = 500;
export const FAVORITES_PAGE_SIZE = 24;

export const favoritesQuerySchema = z
    .object({
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
    })
    .strict();
export type FavoritesQuery = z.infer<typeof favoritesQuerySchema>;
