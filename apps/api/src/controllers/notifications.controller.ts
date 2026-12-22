import {
    Controller,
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
    ApiOperation,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    notificationListQuerySchema,
    type NotificationListQueryInput,
} from "../dtos/notification.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { NotificationsService } from "../notifications/notifications.service";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";

const READ = { bucket: "notifications-read", limit: 120, windowMs: 60_000 };
const WRITE = { bucket: "notifications-write", limit: 60, windowMs: 60_000 };
const anyObject = { type: "object", additionalProperties: true };

@ApiTags("notifications")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "notifications", version: "1" })
export class NotificationsController {
    constructor(private readonly notifications: NotificationsService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "notificationsList",
        summary: "Your notifications, newest first (cursor)",
    })
    @ApiQuery({ name: "cursor", required: false, type: String })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiQuery({ name: "unreadOnly", required: false, type: Boolean })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 429, 500)
    list(
        @CurrentUser() user: UserProfile,
        @Query(new ZodValidationPipe(notificationListQuerySchema))
        query: NotificationListQueryInput,
    ) {
        return this.notifications.list(user.id, query);
    }

    @Get("unread-count")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "notificationsUnreadCount",
        summary: "Number of unread notifications",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 429, 500)
    unread(@CurrentUser() user: UserProfile) {
        return this.notifications.unreadCount(user.id);
    }

    @Post("read-all")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "notificationsReadAll",
        summary: "Mark every notification as read",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 429, 500)
    readAll(@CurrentUser() user: UserProfile) {
        return this.notifications.markAllRead(user.id);
    }

    @Post(":id/read")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "notificationsRead",
        summary: "Mark one notification as read",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    read(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
    ) {
        return this.notifications.markRead(user.id, id);
    }
}
