import { z } from "zod";

export const notificationListQuerySchema = z
    .object({
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
        unreadOnly: z
            .enum(["true", "false"])
            .transform((value) => value === "true")
            .optional(),
    })
    .strict();
export type NotificationListQueryInput = z.output<typeof notificationListQuerySchema>;
