import { z } from "zod";

export const readPageQuery = z.object({
    before: z.string().uuid().optional(),
    limit: z.string().regex(/^(?:[1-9]|[1-9][0-9]|100)$/).optional().transform(value => value === undefined ? 24 : Number(value)),
}).strict();
export type ReadPageQuery = z.infer<typeof readPageQuery>;
export function readPage<T extends { id: string }>(rows: T[], limit: number) {
    const items = rows.slice(0, limit);
    return { items, nextBefore: rows.length > limit ? items[items.length - 1].id : null };
}
