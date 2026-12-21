import { z } from "zod";
import { REPORT_REASONS } from "./moderation.dto";

export const CHAT_PAGE_SIZE = 30;
export const MAX_MESSAGE_LENGTH = 4000;

export const createConversationSchema = z
    .object({
        productId: z.string().uuid(),
        /** Seller-initiated (from an order): the buyer of an existing order for this listing. */
        buyerId: z.string().uuid().optional(),
    })
    .strict();
export type CreateConversationInput = z.output<typeof createConversationSchema>;

export const conversationListQuerySchema = z
    .object({
        cursor: z.string().min(1).max(100).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
    })
    .strict();
export type ConversationListQuery = z.output<typeof conversationListQuerySchema>;

export const messageListQuerySchema = z
    .object({
        cursor: z.string().uuid().optional(),
        /** Polling fallback: only messages newer than this one, oldest first. */
        after: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
    })
    .strict()
    .refine((q) => !(q.cursor && q.after), {
        message: "cursor and after cannot be combined",
    });
export type MessageListQuery = z.output<typeof messageListQuerySchema>;

export const sendMessageSchema = z
    .object({
        body: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
    })
    .strict();
export type SendMessageInput = z.output<typeof sendMessageSchema>;

export const imageMessageFieldsSchema = z
    .object({
        body: z.string().trim().max(MAX_MESSAGE_LENGTH).optional(),
    })
    .strict();

export const reportConversationSchema = z
    .object({
        reasonCode: z.enum(REPORT_REASONS),
        messageId: z.string().uuid().optional(),
        description: z.string().trim().max(500).default(""),
    })
    .strict();
export type ReportConversationInput = z.output<typeof reportConversationSchema>;
