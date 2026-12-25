import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { Prisma } from "../generated/prisma/client";

export type NotificationType =
    | "message"
    | "order_update"
    | "review_received"
    | "moderation"
    | "price_drop"
    | "saved_search_match";

/** Stored in `notifications.payload`; the web renders title/body and links to href. */
export interface NotificationPayload {
    title: string;
    body: string;
    /** In-app path, always starting with "/". */
    href: string;
    [key: string]: unknown;
}

export interface NotificationListQuery {
    cursor?: string;
    limit?: number;
    unreadOnly?: boolean;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const serialize = (row: {
    id: string;
    type: string;
    payload: unknown;
    readAt: Date | null;
    createdAt: Date;
}) => ({
    id: row.id,
    type: row.type,
    payload: row.payload as NotificationPayload,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
});

/**
 * In-app notification center. Producers call `notify*`, which never throws:
 * a failed notification must not break the order, review or chat action that
 * caused it. No email/SMS/push delivery happens here.
 */
@Injectable()
export class NotificationsService {
    private readonly logger = new Logger(NotificationsService.name);

    constructor(private readonly prisma: PrismaService) {}

    async notify(
        userId: string,
        type: NotificationType,
        payload: NotificationPayload,
    ): Promise<void> {
        try {
            await this.prisma.notification.create({
                data: { userId, type, payload: payload as Prisma.InputJsonValue },
            });
        } catch {
            this.logger.warn(`Could not create "${type}" notification`);
        }
    }

    async notifyMany(
        userIds: string[],
        type: NotificationType,
        payload: NotificationPayload,
    ): Promise<void> {
        const unique = [...new Set(userIds)];
        if (unique.length === 0) return;
        try {
            await this.prisma.notification.createMany({
                data: unique.map((userId) => ({
                    userId,
                    type,
                    payload: payload as Prisma.InputJsonValue,
                })),
            });
        } catch {
            this.logger.warn(`Could not create "${type}" notifications`);
        }
    }

    /**
     * New chat message: one unread notification per conversation, bumped (with
     * a running count) instead of one row per message.
     */
    async notifyMessage(input: {
        recipientId: string;
        conversationId: string;
        senderName: string;
        preview: string;
    }): Promise<void> {
        const { recipientId, conversationId, senderName, preview } = input;
        try {
            const existing = await this.prisma.notification.findFirst({
                where: {
                    userId: recipientId,
                    type: "message",
                    readAt: null,
                    payload: { path: ["conversationId"], equals: conversationId },
                },
                orderBy: { createdAt: "desc" },
                select: { id: true, payload: true },
            });
            const previous = Number(
                (existing?.payload as { count?: unknown } | null)?.count ?? 0,
            );
            const count = (Number.isFinite(previous) ? previous : 0) + 1;
            const payload: NotificationPayload = {
                title: `Tin nhắn mới từ ${senderName}`,
                body: preview,
                href: `/messages?c=${conversationId}`,
                conversationId,
                count,
            };
            if (existing)
                await this.prisma.notification.update({
                    where: { id: existing.id },
                    data: {
                        payload: payload as Prisma.InputJsonValue,
                        createdAt: new Date(),
                    },
                });
            else
                await this.prisma.notification.create({
                    data: {
                        userId: recipientId,
                        type: "message",
                        payload: payload as Prisma.InputJsonValue,
                    },
                });
        } catch {
            this.logger.warn("Could not create message notification");
        }
    }

    async list(userId: string, query: NotificationListQuery) {
        const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
        if (query.cursor) {
            const owned = await this.prisma.notification.findFirst({
                where: { id: query.cursor, userId },
                select: { id: true },
            });
            if (!owned) throw new BadRequestException("Invalid cursor");
        }
        const rows = await this.prisma.notification.findMany({
            where: { userId, ...(query.unreadOnly ? { readAt: null } : {}) },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: limit + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        });
        const page = rows.slice(0, limit);
        return {
            items: page.map(serialize),
            nextCursor: rows.length > limit ? page[page.length - 1].id : null,
        };
    }

    async unreadCount(userId: string) {
        const unreadCount = await this.prisma.notification.count({
            where: { userId, readAt: null },
        });
        return { unreadCount };
    }

    async markRead(userId: string, id: string) {
        const row = await this.prisma.notification.findFirst({
            where: { id, userId },
            select: { id: true },
        });
        if (!row) throw new NotFoundException("Notification not found");
        await this.prisma.notification.updateMany({
            where: { id, userId, readAt: null },
            data: { readAt: new Date() },
        });
        return { id, read: true };
    }

    async markAllRead(userId: string) {
        const result = await this.prisma.notification.updateMany({
            where: { userId, readAt: null },
            data: { readAt: new Date() },
        });
        return { updated: result.count };
    }
}
