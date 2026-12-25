import { applyDecorators } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";

export function ApiReadPage() {
    return applyDecorators(
        ApiQuery({ name: "before", required: false, type: String, format: "uuid" }),
        ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 24 } }),
    );
}
