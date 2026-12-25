import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { ChatEventsService, type ChatEvent } from "../chat/chat-events.service";
import { NotificationsService } from "./notifications.service";

/** Turns each new chat message into an in-app notification for the other party. */
@Injectable()
export class ChatNotificationBridge implements OnModuleInit, OnModuleDestroy {
    private off?: () => void;

    constructor(
        private readonly events: ChatEventsService,
        private readonly notifications: NotificationsService,
        private readonly prisma: PrismaService,
    ) {}

    onModuleInit() {
        this.off = this.events.onMessageCreated((event) => {
            void this.handle(event).catch(() => undefined);
        });
    }

    onModuleDestroy() {
        this.off?.();
    }

    async handle(event: ChatEvent) {
        const message = event.data.message as
            | { senderId?: string; body?: string }
            | undefined;
        const senderId = message?.senderId;
        if (!senderId) return;
        const recipientId = event.userIds.find((id) => id !== senderId);
        if (!recipientId) return;
        const sender = await this.prisma.user.findUnique({
            where: { id: senderId },
            select: { displayName: true },
        });
        const body = (message?.body ?? "").trim();
        await this.notifications.notifyMessage({
            recipientId,
            conversationId: event.conversationId,
            senderName: sender?.displayName ?? "Người dùng ReOwn",
            preview: body ? body.slice(0, 120) : "Đã gửi một hình ảnh",
        });
    }
}
