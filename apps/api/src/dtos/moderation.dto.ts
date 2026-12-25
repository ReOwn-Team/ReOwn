import { z } from "zod";

export const REPORT_REASONS = [
    "scam",
    "counterfeit",
    "prohibited_item",
    "inappropriate",
    "harassment",
    "other",
] as const;
export const REPORT_STATUSES = [
    "open",
    "in_review",
    "resolved",
    "dismissed",
] as const;

export const createReportSchema = z
    .object({
        targetType: z.enum(["product", "user"]),
        targetId: z.string().uuid(),
        reasonCode: z.enum(REPORT_REASONS),
        description: z.string().trim().max(1000).default(""),
    })
    .strict();
export type CreateReportInput = z.output<typeof createReportSchema>;

export const reportStatusFilterSchema = z.enum(REPORT_STATUSES).optional();

export const resolveReportSchema = z
    .object({
        decision: z.enum(["resolved", "dismissed"]),
        note: z.string().trim().min(1).max(1000),
        hideProduct: z.boolean().default(false),
    })
    .strict();
export type ResolveReportInput = z.output<typeof resolveReportSchema>;

export const bannedKeywordSchema = z
    .object({ keyword: z.string().trim().min(2).max(100) })
    .strict();
