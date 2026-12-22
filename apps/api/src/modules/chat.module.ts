import { Module } from "@nestjs/common";
import { ChatController } from "../controllers/chat.controller";
import { ChatEventsService } from "../chat/chat-events.service";
import { ChatGateway } from "../chat/chat.gateway";
import { ChatImageService } from "../chat/chat-image.service";
import { ChatRateLimiter } from "../chat/chat-rate-limiter";
import { ChatService } from "../chat/chat.service";
import { ChatTicketProvider } from "../chat/chat-ticket.provider";
import { UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import { PrismaModule } from "../prisma/prisma.module";
import { RedisModule } from "../redis/redis.module";
import { ProductStorageService } from "../storage/product-storage.service";
import { ChatNotificationBridge } from "../notifications/chat-notification-bridge";
import { NotificationsModule } from "../notifications/notifications.module";
import { ModerationModule } from "./moderation.module";
import { UsersModule } from "./users.module";

/** Buyer-seller chat: HTTP API plus a one-way WebSocket push channel. */
@Module({
    imports: [PrismaModule, UsersModule, ModerationModule, RedisModule, NotificationsModule],
    controllers: [ChatController],
    providers: [
        ChatService,
        ChatEventsService,
        ChatGateway,
        ChatImageService,
        ChatRateLimiter,
        ChatTicketProvider,
        ChatNotificationBridge,
        ProductStorageService,
        UserRateLimitGuard,
    ],
    exports: [ChatEventsService],
})
export class ChatModule {}
