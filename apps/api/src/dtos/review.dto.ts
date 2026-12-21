import { z } from "zod";

export const createReviewSchema = z
    .object({
        rating: z.number().int().min(1).max(5),
        comment: z.string().trim().max(500).default(""),
    })
    .strict();
export type CreateReviewInput = z.infer<typeof createReviewSchema>;

export const reviewsQuerySchema = z
    .object({ limit: z.coerce.number().int().min(1).max(50).default(20) })
    .strict();
