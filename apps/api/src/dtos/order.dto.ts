import { z } from "zod";

export const ORDER_STATUSES = [
    "pending",
    "confirmed",
    "handed_over",
    "completed",
    "cancelled",
    "disputed",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const createOrderSchema = z
    .object({
        /** Client-generated per checkout attempt; retrying the same key never creates a second order. */
        idempotencyKey: z.string().uuid(),
        productId: z.string().uuid(),
        /** Only "cash" is implemented; other values are rejected as "in development". */
        paymentMethod: z.string().trim().min(1).max(30).default("cash"),
        fulfillmentMethod: z.enum(["meetup", "shipping"]).default("meetup"),
        recipientName: z.string().trim().min(1).max(200).optional(),
        recipientPhone: z
            .string()
            .trim()
            .regex(/^\+?[0-9]{9,15}$/, "Invalid phone number")
            .optional(),
        meetupLocation: z.string().trim().min(1).max(500).optional(),
        note: z.string().trim().max(500).optional(),
        /** Price the buyer saw; the order is refused if the listing now differs. */
        expectedPrice: z.number().int().min(0).optional(),
    })
    .strict();
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const cancelOrderSchema = z
    .object({ reason: z.string().trim().min(1).max(500).optional() })
    .strict();
export const disputeOrderSchema = z
    .object({ reason: z.string().trim().min(10).max(2000) })
    .strict();

export const listOrdersQuerySchema = z
    .object({
        role: z.enum(["buyer", "seller"]).default("buyer"),
        status: z.enum(ORDER_STATUSES).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
    })
    .strict();

/**
 * Admin outcome for a disputed cash order. There is no escrow or refund in the
 * cash-only model: the admin only records whether the deal went through.
 */
export const resolveDisputeSchema = z
    .object({
        outcome: z.enum(["completed", "cancelled"]),
        note: z.string().trim().min(1).max(1000),
    })
    .strict();
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;
