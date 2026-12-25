import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { ProductListQuery, ProductSort } from "../dtos/product-query.dto";

/** Same visibility rule everywhere the public can read a listing. */
export const PUBLIC_REVIEW_STATUSES = ["approved", "not_required"];

/** Lowercase and strip Vietnamese diacritics (JS twin of immutable_unaccent(lower(x))). */
export function foldVietnamese(value: string): string {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "d")
        .toLowerCase();
}

/** `a:* & b:*` prefix tsquery from user text, or null when nothing searchable. */
export function buildTsQuery(q: string): string | null {
    const tokens = foldVietnamese(q)
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .slice(0, 8);
    return tokens.length ? tokens.map((t) => `${t}:*`).join(" & ") : null;
}

export function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

type Cursor =
    | { s: "new"; t: string; id: string }
    | { s: "price_asc" | "price_desc"; p: number; id: string }
    | { s: "relevance"; o: number };

export function encodeCursor(cursor: Cursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function decodeCursor(value: string, sort: ProductSort): Cursor {
    try {
        const c = JSON.parse(Buffer.from(value, "base64url").toString());
        if (c?.s === sort) {
            if (
                sort === "new" &&
                typeof c.t === "string" &&
                !Number.isNaN(Date.parse(c.t)) &&
                uuid.test(c.id)
            )
                return c;
            if (
                (sort === "price_asc" || sort === "price_desc") &&
                Number.isInteger(c.p) &&
                uuid.test(c.id)
            )
                return c;
            if (sort === "relevance" && Number.isInteger(c.o) && c.o >= 0)
                return c;
        }
    } catch {
        /* fall through */
    }
    throw new BadRequestException("Invalid cursor");
}

export function resolveSort(query: ProductListQuery): ProductSort {
    const hasText = !!query.q && !!buildTsQuery(query.q);
    if (query.sort === "relevance" && !hasText) return "new";
    return query.sort ?? (hasText ? "relevance" : "new");
}

export type BuiltListQuery = {
    sql: Prisma.Sql;
    sort: ProductSort;
    limit: number;
    offset: number;
};

/**
 * Builds the id-ordering query. Rows carry a `k` sort key used to mint the
 * next cursor. Everything user-supplied is bound as a parameter.
 */
export function buildListQuery(query: ProductListQuery): BuiltListQuery {
    const sort = resolveSort(query);
    const where: Prisma.Sql[] = [
        Prisma.sql`p.deleted_at IS NULL`,
        Prisma.sql`p.status = 'published'`,
        Prisma.sql`p.review_status IN (${Prisma.join(PUBLIC_REVIEW_STATUSES)})`,
    ];
    if (query.category?.length)
        where.push(
            Prisma.sql`p.category_id IN (SELECT id FROM categories WHERE name IN (${Prisma.join(query.category)}))`,
        );
    if (query.condition?.length)
        where.push(Prisma.sql`p.condition IN (${Prisma.join(query.condition)})`);
    if (query.minPrice !== undefined)
        where.push(Prisma.sql`p.price >= ${query.minPrice}`);
    if (query.maxPrice !== undefined)
        where.push(Prisma.sql`p.price <= ${query.maxPrice}`);
    if (query.sellerId)
        where.push(Prisma.sql`p.seller_id = ${query.sellerId}::uuid`);
    const location = query.location ? foldVietnamese(query.location).trim() : "";
    if (location)
        where.push(
            Prisma.sql`immutable_unaccent(lower(p.location)) LIKE ${`%${escapeLike(location)}%`}`,
        );
    const tsq = query.q ? buildTsQuery(query.q) : null;
    if (tsq) {
        const like = `%${escapeLike(foldVietnamese(query.q!).trim())}%`;
        where.push(
            Prisma.sql`(p.search_vector @@ to_tsquery('simple', ${tsq}) OR immutable_unaccent(lower(p.title)) LIKE ${like})`,
        );
    }
    const cursor = query.cursor ? decodeCursor(query.cursor, sort) : null;
    let key: Prisma.Sql;
    let order: Prisma.Sql;
    let offset = 0;
    if (sort === "new") {
        key = Prisma.sql`COALESCE(p.published_at, p.created_at)`;
        order = Prisma.sql`ORDER BY k DESC, p.id DESC`;
        if (cursor && cursor.s === "new")
            where.push(
                Prisma.sql`(COALESCE(p.published_at, p.created_at), p.id) < (${cursor.t}::timestamp, ${cursor.id}::uuid)`,
            );
    } else if (sort === "relevance") {
        key = Prisma.sql`ts_rank(p.search_vector, to_tsquery('simple', ${tsq}))`;
        order = Prisma.sql`ORDER BY k DESC, p.id DESC`;
        if (cursor && cursor.s === "relevance") offset = cursor.o;
    } else {
        const asc = sort === "price_asc";
        key = Prisma.sql`p.price`;
        order = asc
            ? Prisma.sql`ORDER BY k ASC, p.id ASC`
            : Prisma.sql`ORDER BY k DESC, p.id DESC`;
        if (cursor && (cursor.s === "price_asc" || cursor.s === "price_desc"))
            where.push(
                asc
                    ? Prisma.sql`(p.price, p.id) > (${cursor.p}, ${cursor.id}::uuid)`
                    : Prisma.sql`(p.price, p.id) < (${cursor.p}, ${cursor.id}::uuid)`,
            );
    }
    const limit = query.limit;
    const sql = Prisma.sql`SELECT p.id, ${key} AS k FROM products p WHERE ${Prisma.join(where, " AND ")} ${order} LIMIT ${limit + 1} OFFSET ${offset}`;
    return { sql, sort, limit, offset };
}

export function nextCursor(
    sort: ProductSort,
    last: { id: string; k: unknown },
    offset: number,
    count: number,
): string {
    if (sort === "new")
        return encodeCursor({
            s: "new",
            t: (last.k as Date).toISOString(),
            id: last.id,
        });
    if (sort === "relevance")
        return encodeCursor({ s: "relevance", o: offset + count });
    return encodeCursor({ s: sort, p: Number(last.k), id: last.id });
}

/** `ten-tin-1a2b3c4d` -> uuid range covering ids that start with the short id. */
export function shortIdRange(slug: string): [string, string] | null {
    const match = /-([0-9a-f]{8})$/.exec(slug);
    if (!match) return null;
    return [
        `${match[1]}-0000-0000-0000-000000000000`,
        `${match[1]}-ffff-ffff-ffff-ffffffffffff`,
    ];
}
