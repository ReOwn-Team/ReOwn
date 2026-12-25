import { applyDecorators } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";

export function ApiCatalogQuery() {
    return applyDecorators(
        ApiQuery({ name: "category", required: false, enum: ["Laptop", "Điện thoại", "Phụ kiện", "Sách", "Đồ dùng", "Sở thích"] }),
        ApiQuery({ name: "search", required: false, type: String, description: "Literal title search, 1–200 trimmed characters" }),
        ApiQuery({ name: "maxPrice", required: false, schema: { type: "integer", minimum: 1, maximum: 1000000000 } }),
        ApiQuery({ name: "sort", required: false, enum: ["new", "price_asc", "price_desc"], description: "Default: new. All sorts use ID as a stable tie-breaker." }),
        ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 50, default: 24 } }),
        ApiQuery({ name: "cursor", required: false, type: String, description: "Opaque continuation cursor; keep filters and sort unchanged." }),
    );
}
