import {
    Body,
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    savedSearchCreateSchema,
    savedSearchUpdateSchema,
    type SavedSearchFilters,
} from "../dtos/listing-management.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { UserRateLimit, UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { SavedSearchesService } from "../services/saved-searches.service";

const READ = { bucket: "saved-searches-read", limit: 120, windowMs: 60_000 };
const WRITE = { bucket: "saved-searches-write", limit: 30, windowMs: 60_000 };
const searchSchema = {
    type: "object" as const,
    properties: {
        id: { type: "string" },
        name: { type: "string" },
        filters: { type: "object" },
        alertEnabled: { type: "boolean" },
        lastAlertAt: { type: "string", nullable: true },
        createdAt: { type: "string" },
    },
};

@ApiTags("saved-searches")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "saved-searches", version: "1" })
export class SavedSearchesController {
    constructor(private readonly searches: SavedSearchesService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({ operationId: "savedSearchesList", summary: "Your saved searches" })
    @ApiResponse({ status: 200, schema: { type: "object", properties: { items: { type: "array", items: searchSchema } } } })
    @ApiErrors(401, 429, 500)
    list(@CurrentUser() user: UserProfile) {
        return this.searches.list(user.id);
    }

    @Post()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "savedSearchesCreate", summary: "Save a search (max 20)" })
    @ApiBody({ schema: { type: "object", required: ["name", "filters"], properties: { name: { type: "string" }, filters: { type: "object" }, alertEnabled: { type: "boolean" } } } })
    @ApiResponse({ status: 201, schema: searchSchema })
    @ApiErrors(400, 401, 422, 429, 500)
    create(
        @Body(new ZodValidationPipe(savedSearchCreateSchema))
        body: { name: string; filters: SavedSearchFilters; alertEnabled: boolean },
        @CurrentUser() user: UserProfile,
    ) {
        return this.searches.create(user.id, body);
    }

    @Patch(":id")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "savedSearchesUpdate", summary: "Rename, change filters or toggle alerts" })
    @ApiBody({ schema: { type: "object", properties: { name: { type: "string" }, filters: { type: "object" }, alertEnabled: { type: "boolean" } } } })
    @ApiResponse({ status: 200, schema: searchSchema })
    @ApiErrors(400, 401, 404, 429, 500)
    update(
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(savedSearchUpdateSchema))
        body: { name?: string; filters?: SavedSearchFilters; alertEnabled?: boolean },
        @CurrentUser() user: UserProfile,
    ) {
        return this.searches.update(user.id, id, body);
    }

    @Delete(":id")
    @Header("Cache-Control", "no-store")
    @HttpCode(204)
    @UserRateLimit(WRITE)
    @ApiOperation({ operationId: "savedSearchesDelete", summary: "Delete a saved search" })
    @ApiResponse({ status: 204 })
    @ApiErrors(400, 401, 404, 429, 500)
    async remove(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UserProfile) {
        await this.searches.remove(user.id, id);
    }
}
