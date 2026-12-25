import {
    Body,
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiOperation,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    bannedKeywordSchema,
    createReportSchema,
    reportStatusFilterSchema,
    resolveReportSchema,
} from "../dtos/moderation.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { UserRateLimit, UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import { AdminGuard } from "../inspection/admin.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { ModerationService } from "../services/moderation.service";
import { adminLimitSchema } from "./admin.controller";

const WRITE = { bucket: "moderation-write", limit: 20, windowMs: 60_000 };
const anyObject = { type: "object" as const, additionalProperties: true };

@ApiTags("moderation")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ version: "1" })
export class ModerationController {
    constructor(private readonly moderation: ModerationService) {}

    @Post("reports")
    @UserRateLimit(WRITE)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "reportCreate",
        summary: "Report a listing or a user (max 5 per hour)",
    })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 201, schema: anyObject })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    createReport(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(createReportSchema))
        body: z.output<typeof createReportSchema>,
    ) {
        return this.moderation.createReport(user.id, body);
    }

    @Get("blocks")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "blocksList", summary: "List users I blocked" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 500)
    blocks(@CurrentUser() user: UserProfile) {
        return this.moderation.listBlocked(user.id);
    }

    @Post("blocks/:userId")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "blockUser", summary: "Block a user (idempotent)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 500)
    block(
        @CurrentUser() user: UserProfile,
        @Param("userId", ParseUUIDPipe) userId: string,
    ) {
        return this.moderation.block(user.id, userId);
    }

    @Delete("blocks/:userId")
    @UserRateLimit(WRITE)
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "unblockUser", summary: "Unblock a user (idempotent)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 500)
    unblock(
        @CurrentUser() user: UserProfile,
        @Param("userId", ParseUUIDPipe) userId: string,
    ) {
        return this.moderation.unblock(user.id, userId);
    }
}

@ApiTags("admin")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, AdminGuard)
@Controller({ path: "admin", version: "1" })
export class AdminModerationController {
    constructor(private readonly moderation: ModerationService) {}

    @Get("reports")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "adminReportsList", summary: "Moderation queue (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 500)
    list(
        @CurrentUser() admin: UserProfile,
        @Query("limit", new ZodValidationPipe(adminLimitSchema)) limit: number,
        @Query("status", new ZodValidationPipe(reportStatusFilterSchema))
        status?: string,
        @Query("cursor", new ZodValidationPipe(z.string().uuid().optional()))
        cursor?: string,
    ) {
        return this.moderation.adminList(admin.id, limit, status, cursor);
    }

    @Get("reports/:id")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "adminReportGet", summary: "Report detail (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 500)
    get(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.moderation.adminGet(admin.id, id);
    }

    @Post("reports/:id/assign")
    @HttpCode(200)
    @ApiOperation({ operationId: "adminReportAssign", summary: "Take a report for review (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 409, 500)
    assign(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.moderation.assign(admin.id, id);
    }

    @Post("reports/:id/resolve")
    @HttpCode(200)
    @ApiOperation({ operationId: "adminReportResolve", summary: "Resolve or dismiss a report (audited)" })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 409, 500)
    resolve(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(resolveReportSchema))
        body: z.output<typeof resolveReportSchema>,
    ) {
        return this.moderation.resolve(admin.id, id, body);
    }

    @Post("moderation/products/:id/unlock")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "adminProductUnlock", summary: "Lift the moderation lock on a listing (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 500)
    unlockProduct(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.moderation.unlockProduct(admin.id, id);
    }

    @Get("banned-keywords")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "adminKeywordsList", summary: "List banned keywords (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 403, 500)
    keywords(@CurrentUser() admin: UserProfile) {
        return this.moderation.listKeywords(admin.id);
    }

    @Post("banned-keywords")
    @ApiOperation({ operationId: "adminKeywordAdd", summary: "Add a banned keyword (audited)" })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 201, schema: anyObject })
    @ApiErrors(400, 401, 403, 409, 500)
    addKeyword(
        @CurrentUser() admin: UserProfile,
        @Body(new ZodValidationPipe(bannedKeywordSchema))
        body: z.output<typeof bannedKeywordSchema>,
    ) {
        return this.moderation.addKeyword(admin.id, body.keyword);
    }

    @Delete("banned-keywords/:id")
    @ApiOperation({ operationId: "adminKeywordRemove", summary: "Remove a banned keyword (audited)" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 500)
    removeKeyword(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.moderation.removeKeyword(admin.id, id);
    }
}
