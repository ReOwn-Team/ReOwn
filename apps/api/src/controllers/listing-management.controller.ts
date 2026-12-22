import type { SchemaObject } from "@nestjs/swagger/dist/interfaces/open-api-spec.interface";
import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiOperation,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import { changePriceSchema } from "../dtos/listing-management.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { ListingManagementService } from "../services/listing-management.service";

const READ = { bucket: "listing-mgmt-read", limit: 120, windowMs: 60_000 };
const WRITE = { bucket: "listing-mgmt-write", limit: 30, windowMs: 60_000 };
const obj = (properties: Record<string, SchemaObject>) => ({
    type: "object" as const,
    properties,
});
const str: SchemaObject = { type: "string" };
const int: SchemaObject = { type: "integer" };

/** Seller-only actions on one's own listing; every lookup is `{ id, sellerId }`. */
@ApiTags("products")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "products/mine/:id", version: "1" })
export class ListingManagementController {
    constructor(private readonly listings: ListingManagementService) {}

    @Get("stats")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "listingStats",
        summary: "Views, favorites and which actions are available now",
    })
    @ApiResponse({ status: 200, schema: obj({ viewCount: int, favoriteCount: int, canBump: { type: "boolean" }, canRenew: { type: "boolean" }, nextBumpAt: { ...str, nullable: true }, expiresAt: { ...str, nullable: true } }) })
    @ApiErrors(400, 401, 404, 429, 500)
    stats(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        return this.listings.stats(id, user.id);
    }

    @Post("bump")
    @Header("Cache-Control", "no-store")
    @HttpCode(200)
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "listingBump", summary: "Đẩy tin lên đầu (once per 24 hours)" })
    @ApiResponse({ status: 200, schema: obj({ id: str, bumpedAt: str, nextBumpAt: str }) })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    bump(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        return this.listings.bump(id, user.id);
    }

    @Post("renew")
    @Header("Cache-Control", "no-store")
    @HttpCode(200)
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "listingRenew", summary: "Gia hạn tin (within 7 days of expiry), +30 days" })
    @ApiResponse({ status: 200, schema: obj({ id: str, expiresAt: str }) })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    renew(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        return this.listings.renew(id, user.id);
    }

    @Post("sold")
    @Header("Cache-Control", "no-store")
    @HttpCode(200)
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "listingMarkSold", summary: "Đánh dấu đã bán (idempotent)" })
    @ApiResponse({ status: 200, schema: obj({ id: str, status: str, soldAt: str }) })
    @ApiErrors(400, 401, 404, 429, 500)
    sold(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        return this.listings.markSold(id, user.id);
    }

    @Post("price")
    @Header("Cache-Control", "no-store")
    @HttpCode(200)
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "listingChangePrice", summary: "Sửa giá; the old price is kept in the history" })
    @ApiBody({ schema: { type: "object", required: ["price"], properties: { price: { type: "integer", minimum: 1, maximum: 1000000000 } } } })
    @ApiResponse({ status: 200, schema: obj({ id: str, price: int, previousPrice: int }) })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    price(
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(changePriceSchema)) body: { price: number },
        @CurrentUser() user: UserProfile,
    ) {
        return this.listings.changePrice(id, user.id, body.price);
    }

    @Get("price-history")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({ operationId: "listingPriceHistory", summary: "Your price edits, newest first" })
    @ApiResponse({ status: 200, schema: obj({ items: { type: "array", items: obj({ oldPrice: int, newPrice: int, changedAt: str }) } }) })
    @ApiErrors(400, 401, 404, 429, 500)
    priceHistory(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        return this.listings.priceHistory(id, user.id);
    }
}
