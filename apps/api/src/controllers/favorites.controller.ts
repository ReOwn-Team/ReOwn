import {
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Put,
    Query,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiOperation,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import { favoritesQuerySchema, type FavoritesQuery } from "../dtos/favorite.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { FavoritesService } from "../services/favorites.service";

const READ = { bucket: "favorites-read", limit: 120, windowMs: 60_000 };
const WRITE = { bucket: "favorites-write", limit: 60, windowMs: 60_000 };
const productRef = { $ref: "#/components/schemas/ProductResponse" };

@ApiTags("favorites")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "favorites", version: "1" })
export class FavoritesController {
    constructor(private readonly favorites: FavoritesService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "favoritesList",
        summary: "List your saved listings, newest first, with cursor paging",
    })
    @ApiQuery({ name: "cursor", required: false, type: String })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiResponse({
        status: 200,
        schema: {
            type: "object",
            required: ["items", "nextCursor"],
            properties: {
                items: {
                    type: "array",
                    items: {
                        type: "object",
                        required: ["id", "createdAt", "product"],
                        properties: {
                            id: { type: "string", format: "uuid" },
                            createdAt: { type: "string" },
                            product: productRef,
                        },
                    },
                },
                nextCursor: { type: "string", nullable: true },
            },
        },
    })
    @ApiErrors(400, 401, 404, 429, 500)
    list(
        @CurrentUser() user: UserProfile,
        @Query(new ZodValidationPipe(favoritesQuerySchema))
        query: FavoritesQuery,
    ) {
        return this.favorites.list(user.id, query);
    }

    @Get("ids")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "favoritesIds",
        summary: "Ids of all your saved listings, for syncing hearts across devices",
    })
    @ApiResponse({
        status: 200,
        schema: {
            type: "object",
            required: ["productIds"],
            properties: {
                productIds: {
                    type: "array",
                    items: { type: "string", format: "uuid" },
                },
            },
        },
    })
    @ApiErrors(401, 429, 500)
    ids(@CurrentUser() user: UserProfile) {
        return this.favorites.ids(user.id);
    }

    @Put(":productId")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "favoritesSave",
        summary: "Save a published listing (idempotent)",
    })
    @ApiResponse({
        status: 200,
        schema: {
            type: "object",
            required: ["productId", "saved"],
            properties: {
                productId: { type: "string", format: "uuid" },
                saved: { type: "boolean", enum: [true] },
            },
        },
    })
    @ApiErrors(400, 401, 404, 422, 429, 500)
    save(
        @CurrentUser() user: UserProfile,
        @Param("productId", ParseUUIDPipe) productId: string,
    ) {
        return this.favorites.save(user.id, productId);
    }

    @Delete(":productId")
    @HttpCode(204)
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "favoritesRemove",
        summary: "Unsave a listing (idempotent)",
    })
    @ApiResponse({ status: 204, description: "Removed or already absent" })
    @ApiErrors(400, 401, 429, 500)
    remove(
        @CurrentUser() user: UserProfile,
        @Param("productId", ParseUUIDPipe) productId: string,
    ) {
        return this.favorites.remove(user.id, productId);
    }
}
