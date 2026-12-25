import type {} from "multer";
import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    Param,
    ParseIntPipe,
    ParseUUIDPipe,
    Post,
    Query,
    Req,
    Res,
    UploadedFile,
    UseGuards,
    UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
    ApiBearerAuth,
    ApiBody,
    ApiConsumes,
    ApiOperation,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { z } from "zod";
import {
    CHAT_IMAGE_MAX_BYTES,
} from "../chat/chat-image.service";
import {
    CHAT_TICKET_TTL_SECONDS,
    ChatTicketProvider,
} from "../chat/chat-ticket.provider";
import { ChatService } from "../chat/chat.service";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    conversationListQuerySchema,
    createConversationSchema,
    imageMessageFieldsSchema,
    messageListQuerySchema,
    reportConversationSchema,
    sendMessageSchema,
} from "../dtos/chat.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { AccessTokenProvider } from "../providers/access-token.provider";

const READ = { bucket: "chat-read", limit: 240, windowMs: 60_000 };
const WRITE = { bucket: "chat-write", limit: 60, windowMs: 60_000 };
const UPLOAD = { bucket: "chat-upload", limit: 12, windowMs: 60_000 };
const anyObject = { type: "object" as const, additionalProperties: true };

const imageUpload = FileInterceptor("file", {
    limits: {
        fileSize: CHAT_IMAGE_MAX_BYTES,
        files: 1,
        fields: 2,
        fieldSize: 16384,
        parts: 3,
    },
});

/** Optional wss:// (or ws:// for localhost) URL the browser may open directly. */
export function realtimeUrl(env = process.env.CHAT_WS_URL): string | null {
    if (!env) return null;
    try {
        const url = new URL(env);
        if (!["wss:", "ws:"].includes(url.protocol) || url.username || url.password)
            return null;
        if (
            url.protocol === "ws:" &&
            !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        )
            return null;
        return url.toString();
    } catch {
        return null;
    }
}

@ApiTags("chat")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "chat", version: "1" })
export class ChatController {
    constructor(
        private readonly chat: ChatService,
        private readonly tickets: ChatTicketProvider,
        private readonly accessTokens: AccessTokenProvider,
    ) {}

    @Post("conversations")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "chatConversationOpen",
        summary: "Open (or fetch) the conversation about a listing",
    })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 429, 500)
    open(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(createConversationSchema))
        body: z.output<typeof createConversationSchema>,
    ) {
        return this.chat.open(user.id, body);
    }

    @Get("conversations")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "chatConversationsList",
        summary: "Inbox: conversations with unread counts, newest first (cursor)",
    })
    @ApiQuery({ name: "cursor", required: false, type: String })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 429, 500)
    list(
        @CurrentUser() user: UserProfile,
        @Query(new ZodValidationPipe(conversationListQuerySchema))
        query: z.output<typeof conversationListQuerySchema>,
    ) {
        return this.chat.list(user.id, query);
    }

    @Get("unread-count")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "chatUnreadCount",
        summary: "Total unread messages",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 429, 500)
    unread(@CurrentUser() user: UserProfile) {
        return this.chat.unreadCount(user.id);
    }

    @Post("realtime-ticket")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "chatRealtimeTicket",
        summary:
            "Mint a 30 second single-use ticket for the chat WebSocket (url is null when WebSocket is not configured: poll instead)",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 429, 500)
    ticket(@CurrentUser() _user: UserProfile, @Req() request: Request) {
        const url = realtimeUrl();
        if (!url) return { url: null, ticket: null, expiresIn: 0 };
        const { userId, familyId } = this.accessTokens.verify(
            /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")![1],
        );
        return {
            url,
            ticket: this.tickets.issue(userId, familyId),
            expiresIn: CHAT_TICKET_TTL_SECONDS,
        };
    }

    @Get("conversations/:id")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({ operationId: "chatConversationGet", summary: "Conversation header" })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    get(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.chat.get(user.id, id);
    }

    @Get("conversations/:id/messages")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "chatMessagesList",
        summary:
            "Messages, newest first with cursor; use after=<messageId> to poll for newer ones (oldest first)",
    })
    @ApiQuery({ name: "cursor", required: false, type: String })
    @ApiQuery({ name: "after", required: false, type: String })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    messages(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Query(new ZodValidationPipe(messageListQuerySchema))
        query: z.output<typeof messageListQuerySchema>,
    ) {
        return this.chat.messages(user.id, id, query);
    }

    @Post("conversations/:id/messages")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "chatMessageSend",
        summary: "Send a text message (40/min per user, 15 per 30s per conversation)",
    })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 201, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 422, 429, 500)
    send(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(sendMessageSchema))
        body: z.output<typeof sendMessageSchema>,
    ) {
        return this.chat.send(user.id, id, body.body);
    }

    @Post("conversations/:id/messages/image")
    @UserRateLimit(UPLOAD)
    @Header("Cache-Control", "no-store")
    @UseInterceptors(imageUpload)
    @ApiOperation({
        operationId: "chatMessageSendImage",
        summary:
            "Send one photo (JPEG/PNG/WebP up to 5 MB, metadata removed) with an optional caption",
    })
    @ApiConsumes("multipart/form-data")
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 201, schema: anyObject })
    @ApiErrors(400, 401, 403, 404, 413, 422, 429, 500, 503)
    sendImage(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() fields: unknown,
    ) {
        if (!file) throw new BadRequestException("Thiếu ảnh");
        const parsed = new ZodValidationPipe(imageMessageFieldsSchema).transform(
            fields ?? {},
        );
        return this.chat.sendWithImage(user.id, id, parsed.body ?? "", file.buffer);
    }

    @Get("conversations/:id/messages/:messageId/images/:index")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "chatMessageImage",
        summary: "Photo attached to a message (participants only)",
    })
    @ApiResponse({
        status: 200,
        content: { "image/webp": { schema: { type: "string", format: "binary" } } },
    })
    @ApiErrors(400, 401, 404, 429, 500, 503)
    async image(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Param("messageId", ParseUUIDPipe) messageId: string,
        @Param("index", ParseIntPipe) index: number,
        @Res() response: Response,
    ) {
        const bytes = await this.chat.image(user.id, id, messageId, index);
        response.setHeader("Content-Type", "image/webp");
        response.setHeader("Cache-Control", "private, max-age=3600");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Disposition", "inline");
        response.send(bytes);
    }

    @Post("conversations/:id/read")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "chatConversationRead",
        summary: "Mark the other party's messages as read",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    read(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.chat.markRead(user.id, id);
    }

    @Post("conversations/:id/block")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "chatConversationBlock",
        summary: "Block the other party; the conversation becomes blocked",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    block(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.chat.block(user.id, id);
    }

    @Delete("conversations/:id/block")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "chatConversationUnblock",
        summary: "Unblock the other party (reopens the conversation unless they blocked you)",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(400, 401, 404, 429, 500)
    unblock(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.chat.unblock(user.id, id);
    }

    @Post("conversations/:id/report")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "chatConversationReport",
        summary:
            "Report the other party or one of their messages (shares the 5 per hour report limit)",
    })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 201, schema: anyObject })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    report(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(reportConversationSchema))
        body: z.output<typeof reportConversationSchema>,
    ) {
        return this.chat.report(user.id, id, body);
    }
}
