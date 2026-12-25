import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

export const catalogQuerySchema = z.object({
    category: z.enum(["Laptop", "Điện thoại", "Phụ kiện", "Sách", "Đồ dùng", "Sở thích"]).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    maxPrice: z.string().regex(/^\d{1,10}$/).transform(Number).pipe(z.number().int().min(1).max(1000000000)).optional(),
    sort: z.enum(["new", "price_asc", "price_desc"]).default("new"),
    limit: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(50)).default("24"),
    cursor: z.string().min(1).max(2048).optional(),
}).strict();
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;
const cursorSchema = z.object({
    id: z.string().uuid(),
    createdAt: z.string().datetime(),
    price: z.number().int().min(1).max(1000000000),
    scope: z.string().max(1024),
}).strict();
export type CatalogCursor = z.infer<typeof cursorSchema>;

export function catalogScope(query: CatalogQuery, sellerId?: string): string {
    return JSON.stringify([sellerId ?? null, query.category ?? null, query.search ?? null, query.maxPrice ?? null, query.sort]);
}
export function decodeCatalogCursor(query: CatalogQuery, sellerId?: string): CatalogCursor | undefined {
    if (!query.cursor) return;
    try {
        if (!/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new Error();
        const cursor = cursorSchema.parse(JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")));
        if (cursor.scope !== catalogScope(query, sellerId)) throw new Error();
        return cursor;
    } catch {
        throw new BadRequestException("Invalid catalog cursor for these filters");
    }
}
