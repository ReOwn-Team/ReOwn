import { BadRequestException } from "@nestjs/common";
import {
    buildListQuery,
    buildTsQuery,
    decodeCursor,
    encodeCursor,
    escapeLike,
    foldVietnamese,
    nextCursor,
    resolveSort,
    shortIdRange,
} from "../../../src/services/product-catalog";
import { productListQuerySchema } from "../../../src/dtos/product-query.dto";

const parse = (input: Record<string, string>) =>
    productListQuerySchema.parse(input);
const id = "11111111-2222-4333-8444-555555555555";

describe("search text helpers", () => {
    it("folds Vietnamese diacritics including đ", () => {
        expect(foldVietnamese("Điện thoại Đẹp")).toBe("dien thoai dep");
    });
    it("builds a prefix tsquery and rejects text with no tokens", () => {
        expect(buildTsQuery("Điện thoại  iPhone")).toBe(
            "dien:* & thoai:* & iphone:*",
        );
        expect(buildTsQuery("'; DROP--")).toBe("drop:*");
        expect(buildTsQuery("!!!")).toBeNull();
    });
    it("escapes LIKE wildcards", () => {
        expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    });
});

describe("query validation", () => {
    it("applies defaults, splits lists and rejects unknown keys", () => {
        const q = parse({ category: "Laptop, Sách", limit: "10" });
        expect(q.category).toEqual(["Laptop", "Sách"]);
        expect(q.limit).toBe(10);
        expect(() => parse({ nope: "1" })).toThrow();
        expect(() => parse({ limit: "500" })).toThrow();
        expect(() => parse({ minPrice: "9", maxPrice: "1" })).toThrow();
    });
});

describe("buildListQuery", () => {
    it("defaults to newest first, public only, parameterised", () => {
        const built = buildListQuery(parse({}));
        expect(built.sort).toBe("new");
        expect(built.sql.sql).toContain("p.status = 'published'");
        expect(built.sql.sql).toContain("review_status IN");
        expect(built.sql.sql).toContain("ORDER BY k DESC, p.id DESC");
        expect(built.sql.values).toContain(25);
    });
    it("never inlines user input", () => {
        const evil = "x'; DROP TABLE products;--";
        const built = buildListQuery(
            parse({ q: evil, location: evil, category: evil, condition: evil }),
        );
        expect(built.sql.sql).not.toContain("DROP");
        expect(built.sql.values.some((v) => String(v).includes("drop"))).toBe(
            true,
        );
    });
    it("search uses the vector and the unaccent trigram expression, ranks by default", () => {
        const built = buildListQuery(parse({ q: "máy ảnh" }));
        expect(built.sort).toBe("relevance");
        expect(built.sql.sql).toContain("p.search_vector @@ to_tsquery");
        expect(built.sql.sql).toContain("immutable_unaccent(lower(p.title)) LIKE");
        expect(built.sql.values).toContain("may:* & anh:*");
        expect(built.sql.values).toContain("%may anh%");
    });
    it("falls back to newest when relevance is asked without searchable text", () => {
        expect(resolveSort(parse({ sort: "relevance" }))).toBe("new");
        expect(resolveSort(parse({ q: "!!!" }))).toBe("new");
        expect(resolveSort(parse({ q: "ao", sort: "price_asc" }))).toBe(
            "price_asc",
        );
    });
    it("adds price, seller and category filters", () => {
        const built = buildListQuery(
            parse({ minPrice: "100", maxPrice: "900", sellerId: id, category: "Laptop" }),
        );
        expect(built.sql.sql).toContain("p.price >=");
        expect(built.sql.sql).toContain("p.price <=");
        expect(built.sql.sql).toContain("p.seller_id =");
        expect(built.sql.sql).toContain("FROM categories");
    });
    it("applies keyset conditions from the cursor", () => {
        const t = "2026-01-02T03:04:05.000Z";
        const built = buildListQuery(
            parse({ cursor: encodeCursor({ s: "new", t, id }) }),
        );
        expect(built.sql.sql).toContain("< (");
        expect(built.sql.values).toContain(t);
        const price = buildListQuery(
            parse({
                sort: "price_asc",
                cursor: encodeCursor({ s: "price_asc", p: 5, id }),
            }),
        );
        expect(price.sql.sql).toContain("(p.price, p.id) >");
        const rel = buildListQuery(
            parse({ q: "ao", cursor: encodeCursor({ s: "relevance", o: 24 }) }),
        );
        expect(rel.offset).toBe(24);
    });
});

describe("cursors", () => {
    it("rejects garbage and cursors minted for another sort", () => {
        expect(() => decodeCursor("%%%", "new")).toThrow(BadRequestException);
        const other = encodeCursor({ s: "price_asc", p: 1, id });
        expect(() => decodeCursor(other, "new")).toThrow(BadRequestException);
        expect(() =>
            decodeCursor(
                Buffer.from(JSON.stringify({ s: "new", t: "x", id })).toString(
                    "base64url",
                ),
                "new",
            ),
        ).toThrow(BadRequestException);
    });
    it("round-trips what nextCursor mints", () => {
        const date = new Date("2026-05-06T07:08:09.000Z");
        const c = nextCursor("new", { id, k: date }, 0, 24);
        expect(decodeCursor(c, "new")).toEqual({
            s: "new",
            t: date.toISOString(),
            id,
        });
        expect(decodeCursor(nextCursor("price_desc", { id, k: 77 }, 0, 24), "price_desc")).toMatchObject({ p: 77 });
        expect(decodeCursor(nextCursor("relevance", { id, k: 0.1 }, 24, 24), "relevance")).toEqual({ s: "relevance", o: 48 });
    });
});

describe("shortIdRange", () => {
    it("covers every uuid sharing the 8-hex suffix", () => {
        expect(shortIdRange("may-anh-1a2b3c4d")).toEqual([
            "1a2b3c4d-0000-0000-0000-000000000000",
            "1a2b3c4d-ffff-ffff-ffff-ffffffffffff",
        ]);
        expect(shortIdRange("no-short-id")).toBeNull();
    });
});
