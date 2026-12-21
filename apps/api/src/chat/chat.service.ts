import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import {
    CHAT_PAGE_SIZE,
    type ConversationListQuery,
    type CreateConversationInput,
    type MessageListQuery,
    type ReportConversationInput,
} from "../dtos/chat.dto";
import { detectScamSignals } from "../moderation/scam-detector";
import { ACTIVE_USER_STATUS } from "../models/user.model";
import { PrismaService } from "../prisma/prisma.service";
import { KeywordFilterService } from "../services/keyword-filter.service";
import { ModerationService } from "../services/moderation.service";
import { ChatEventsService } from "./chat-events.service";
import { ChatImageService } from "./chat-image.service";
import {
    ChatRateLimiter,
    SEND_PER_CONVERSATION,
    SEND_PER_USER,
} from "./chat-rate-limiter";

const MESSAGE_BLOCKED = "Hội thoại đã bị chặn, không thể nhắn tin";
const CURSOR = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)_([0-9a-f-]{36})$/i;

const conversationSelect = {
    id: true,
    productId: true,
    buyerId: true,
    sellerId: true,
    status: true,
    lastMessageAt: true,
    createdAt: true,
    product: {
        select: {
            id: true,
            slug: true,
            title: true,
            images: {
                orderBy: { sortOrder: "asc" },
                take: 1,
                select: { id: true },
            },
        },
    },
    buyer: { select: { id: true, displayName: true } },
    seller: { select: { id: true, displayName: true } },
} satisfies Prisma.ConversationSelect;
type ConversationRow = Prisma.ConversationGetPayload<{
    select: typeof conversationSelect;
}>;

type MessageRow = {
    id: string;
    conversationId: string;
    senderId: string;
    body: string;
    imageKeys: string[];
    readAt: Date | null;
    createdAt: Date;
};

export function serializeMessage(row: MessageRow) {
    return {
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        body: row.body,
        // Object keys never leave the server; images are fetched through an authorised route.
        images: row.imageKeys.map((_, index) => ({
            url: `/api/chat/conversations/${row.conversationId}/messages/${row.id}/images/${index}`,
        })),
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        // Heuristic warning for the recipient; the message is never blocked for it.
        scamSignals: detectScamSignals(row.body),
    };
}

/**
 * Every operation first resolves the conversation through `mine()`, which only
 * matches when the caller is the buyer or the seller. Anyone else gets 404, so
 * conversation and message ids cannot be probed (IDOR).
 */
@Injectable()
export class ChatService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly moderation: ModerationService,
        private readonly keywords: KeywordFilterService,
        private readonly events: ChatEventsService,
        private readonly limiter: ChatRateLimiter,
        private readonly images: ChatImageService,
    ) {}

    private async mine(userId: string, id: string) {
        const conversation = await this.prisma.conversation.findFirst({
            where: {
                id,
                OR: [{ buyerId: userId }, { sellerId: userId }],
            },
            select: conversationSelect,
        });
        if (!conversation) throw new NotFoundException("Conversation not found");
        return conversation;
    }

    private other(conversation: { buyerId: string; sellerId: string }, userId: string) {
        return conversation.buyerId === userId
            ? conversation.sellerId
            : conversation.buyerId;
    }

    private summary(row: ConversationRow, userId: string) {
        const counterpart = row.buyerId === userId ? row.seller : row.buyer;
        return {
            id: row.id,
            status: row.status,
            lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
            createdAt: row.createdAt.toISOString(),
            role: row.buyerId === userId ? ("buyer" as const) : ("seller" as const),
            counterpart,
            product: {
                id: row.product.id,
                slug: row.product.slug,
                title: row.product.title,
                imageUrl: row.product.images[0]
                    ? `/api/product-images/${row.product.images[0].id}`
                    : null,
            },
        };
    }

    // ---- conversations ----

    async open(userId: string, input: CreateConversationInput) {
        const sellerPath = input.buyerId !== undefined;
        const product = await this.prisma.product.findFirst({
            where: sellerPath
                ? { id: input.productId, deletedAt: null }
                : {
                      id: input.productId,
                      deletedAt: null,
                      status: "published",
                      reviewStatus: { in: ["approved", "not_required"] },
                  },
            select: { id: true, sellerId: true },
        });
        if (!product) throw new NotFoundException("Product not found");
        let buyerId = userId;
        if (sellerPath) {
            // A seller may only start a chat with someone who ordered this listing.
            if (product.sellerId !== userId || input.buyerId === userId)
                throw new NotFoundException("Product not found");
            buyerId = input.buyerId!;
            const order = await this.prisma.order.findFirst({
                where: { productId: product.id, buyerId, sellerId: userId },
                select: { id: true },
            });
            if (!order) throw new NotFoundException("Product not found");
        } else if (product.sellerId === userId) {
            throw new BadRequestException("Không thể nhắn tin cho chính bạn");
        }
        const sellerId = product.sellerId;
        const counterpartId = sellerPath ? buyerId : sellerId;
        const counterpart = await this.prisma.user.findUnique({
            where: { id: counterpartId },
            select: { status: true },
        });
        if (!counterpart || counterpart.status !== ACTIVE_USER_STATUS)
            throw new NotFoundException("User not found");
        if (await this.moderation.isBlockedEitherWay(userId, counterpartId))
            throw new ForbiddenException(MESSAGE_BLOCKED);
        const row = await this.prisma.conversation.upsert({
            where: { productId_buyerId: { productId: product.id, buyerId } },
            create: { productId: product.id, buyerId, sellerId },
            update: {},
            select: conversationSelect,
        });
        return this.summary(row, userId);
    }

    async get(userId: string, id: string) {
        const row = await this.mine(userId, id);
        const block = await this.prisma.block.findFirst({
            where: { blockerId: userId, blockedId: this.other(row, userId) },
            select: { blockerId: true },
        });
        return { ...this.summary(row, userId), blockedByMe: !!block };
    }

    async list(userId: string, query: ConversationListQuery) {
        const take = query.limit ?? 20;
        const filters: Prisma.ConversationWhereInput[] = [
            { OR: [{ buyerId: userId }, { sellerId: userId }] },
            { lastMessageAt: { not: null } },
        ];
        if (query.cursor) {
            const match = CURSOR.exec(query.cursor);
            if (!match) throw new BadRequestException("Invalid cursor");
            const at = new Date(match[1]);
            if (Number.isNaN(at.getTime())) throw new BadRequestException("Invalid cursor");
            filters.push({
                OR: [
                    { lastMessageAt: { lt: at } },
                    { lastMessageAt: at, id: { lt: match[2] } },
                ],
            });
        }
        const rows = await this.prisma.conversation.findMany({
            where: { AND: filters },
            orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
            take: take + 1,
            select: conversationSelect,
        });
        const hasMore = rows.length > take;
        const page = rows.slice(0, take);
        const ids = page.map((row) => row.id);
        const [unread, lasts] = ids.length
            ? await Promise.all([
                  this.prisma.message.groupBy({
                      by: ["conversationId"],
                      where: {
                          conversationId: { in: ids },
                          senderId: { not: userId },
                          readAt: null,
                      },
                      _count: { _all: true },
                  }),
                  Promise.all(
                      ids.map((conversationId) =>
                          this.prisma.message.findFirst({
                              where: { conversationId },
                              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                              select: {
                                  id: true,
                                  conversationId: true,
                                  senderId: true,
                                  body: true,
                                  imageKeys: true,
                                  createdAt: true,
                              },
                          }),
                      ),
                  ),
              ])
            : [[], []];
        const unreadBy = new Map(
            unread.map((u) => [u.conversationId, u._count._all]),
        );
        const lastBy = new Map(
            lasts.flatMap((m) => (m ? [[m.conversationId, m] as const] : [])),
        );
        const last = page[page.length - 1];
        return {
            items: page.map((row) => {
                const message = lastBy.get(row.id);
                return {
                    ...this.summary(row, userId),
                    unreadCount: unreadBy.get(row.id) ?? 0,
                    lastMessage: message
                        ? {
                              senderId: message.senderId,
                              preview:
                                  message.body.slice(0, 120) ||
                                  (message.imageKeys.length ? "[Hình ảnh]" : ""),
                              createdAt: message.createdAt.toISOString(),
                          }
                        : null,
                };
            }),
            nextCursor:
                hasMore && last?.lastMessageAt
                    ? `${last.lastMessageAt.toISOString()}_${last.id}`
                    : null,
        };
    }

    async unreadCount(userId: string) {
        const count = await this.prisma.message.count({
            where: {
                senderId: { not: userId },
                readAt: null,
                conversation: { OR: [{ buyerId: userId }, { sellerId: userId }] },
            },
        });
        return { unreadCount: count };
    }

    // ---- messages ----

    async messages(userId: string, conversationId: string, query: MessageListQuery) {
        await this.mine(userId, conversationId);
        const take = query.limit ?? CHAT_PAGE_SIZE;
        const select = {
            id: true,
            conversationId: true,
            senderId: true,
            body: true,
            imageKeys: true,
            readAt: true,
            createdAt: true,
        } as const;
        const anchor = query.cursor ?? query.after;
        if (anchor) {
            const owned = await this.prisma.message.findFirst({
                where: { id: anchor, conversationId },
                select: { id: true },
            });
            if (!owned) throw new BadRequestException("Invalid cursor");
        }
        if (query.after) {
            const rows = await this.prisma.message.findMany({
                where: { conversationId },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                cursor: { id: query.after },
                skip: 1,
                take,
                select,
            });
            return { items: rows.map(serializeMessage), nextCursor: null };
        }
        const rows = await this.prisma.message.findMany({
            where: { conversationId },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            take: take + 1,
            select,
        });
        const hasMore = rows.length > take;
        const items = rows.slice(0, take);
        return {
            items: items.map(serializeMessage),
            nextCursor: hasMore ? items[items.length - 1].id : null,
        };
    }

    private async assertCanSend(
        conversation: ConversationRow,
        userId: string,
    ) {
        if (conversation.status !== "active")
            throw new ForbiddenException(MESSAGE_BLOCKED);
        if (
            await this.moderation.isBlockedEitherWay(
                userId,
                this.other(conversation, userId),
            )
        )
            throw new ForbiddenException(MESSAGE_BLOCKED);
    }

    /** Text message (HTTP or realtime). Image messages call `sendWithImage`. */
    async send(userId: string, conversationId: string, body: string) {
        return this.create(userId, conversationId, body, null);
    }

    async sendWithImage(
        userId: string,
        conversationId: string,
        body: string,
        file: Buffer,
    ) {
        // Cheap checks first so we never process or store an image we would reject.
        const conversation = await this.mine(userId, conversationId);
        await this.assertCanSend(conversation, userId);
        if (body) await this.keywords.assertAllowed(body);
        const key = await this.images.store(file);
        try {
            return await this.create(userId, conversationId, body, key);
        } catch (error) {
            await this.images.discard([key]);
            throw error;
        }
    }

    private async create(
        userId: string,
        conversationId: string,
        body: string,
        imageKey: string | null,
    ) {
        const conversation = await this.mine(userId, conversationId);
        await this.assertCanSend(conversation, userId);
        this.limiter.hit(`user:${userId}`, SEND_PER_USER.limit, SEND_PER_USER.windowMs);
        this.limiter.hit(
            `conv:${userId}:${conversationId}`,
            SEND_PER_CONVERSATION.limit,
            SEND_PER_CONVERSATION.windowMs,
        );
        if (body) await this.keywords.assertAllowed(body);
        const message = await this.prisma.$transaction(async (tx) => {
            const created = await tx.message.create({
                data: {
                    conversationId,
                    senderId: userId,
                    body,
                    imageKeys: imageKey ? [imageKey] : [],
                },
                select: {
                    id: true,
                    conversationId: true,
                    senderId: true,
                    body: true,
                    imageKeys: true,
                    readAt: true,
                    createdAt: true,
                },
            });
            await tx.conversation.update({
                where: { id: conversationId },
                data: { lastMessageAt: created.createdAt },
            });
            return created;
        });
        const payload = serializeMessage(message);
        this.events.publish({
            type: "message.created",
            conversationId,
            userIds: [conversation.buyerId, conversation.sellerId],
            data: { message: payload },
        });
        return payload;
    }

    async markRead(userId: string, conversationId: string) {
        const conversation = await this.mine(userId, conversationId);
        const readAt = new Date();
        const result = await this.prisma.message.updateMany({
            where: {
                conversationId,
                senderId: { not: userId },
                readAt: null,
            },
            data: { readAt },
        });
        if (result.count > 0)
            this.events.publish({
                type: "message.read",
                conversationId,
                userIds: [conversation.buyerId, conversation.sellerId],
                data: {
                    readerId: userId,
                    readAt: readAt.toISOString(),
                    count: result.count,
                },
            });
        return { updated: result.count };
    }

    async image(
        userId: string,
        conversationId: string,
        messageId: string,
        index: number,
    ) {
        await this.mine(userId, conversationId);
        const message = await this.prisma.message.findFirst({
            where: { id: messageId, conversationId },
            select: { imageKeys: true },
        });
        const key = message?.imageKeys[index];
        if (!key) throw new NotFoundException();
        return this.images.read(key);
    }

    // ---- housekeeping ----

    /**
     * Deletes a conversation (messages cascade, report evidence is set to
     * NULL) and then removes its photos from storage. System/admin use only:
     * there is no participant check here. Object deletion runs after the rows
     * are gone, so a storage failure leaves an orphan object, never a message
     * pointing at a missing photo.
     */
    async deleteConversation(conversationId: string) {
        const rows = await this.prisma.message.findMany({
            where: { conversationId, imageKeys: { isEmpty: false } },
            select: { imageKeys: true },
        });
        const keys = [...new Set(rows.flatMap((row) => row.imageKeys))];
        const { count } = await this.prisma.conversation.deleteMany({
            where: { id: conversationId },
        });
        if (count === 0) return { deleted: false, imagesRemoved: 0 };
        const imagesRemoved = await this.images.discard(keys);
        return { deleted: true, imagesRemoved };
    }

    // ---- moderation ----

    private pair(conversation: { buyerId: string; sellerId: string }) {
        return {
            OR: [
                { buyerId: conversation.buyerId, sellerId: conversation.sellerId },
                { buyerId: conversation.sellerId, sellerId: conversation.buyerId },
            ],
        };
    }

    async block(userId: string, conversationId: string) {
        const conversation = await this.mine(userId, conversationId);
        await this.moderation.block(userId, this.other(conversation, userId));
        await this.prisma.conversation.updateMany({
            where: this.pair(conversation),
            data: { status: "blocked" },
        });
        this.events.publish({
            type: "conversation.blocked",
            conversationId,
            userIds: [conversation.buyerId, conversation.sellerId],
            data: {},
        });
        return { blocked: true, status: "blocked" };
    }

    async unblock(userId: string, conversationId: string) {
        const conversation = await this.mine(userId, conversationId);
        const otherId = this.other(conversation, userId);
        await this.moderation.unblock(userId, otherId);
        // The other party may still have blocked me; only reopen when no block remains.
        const stillBlocked = await this.moderation.isBlockedEitherWay(
            userId,
            otherId,
        );
        if (!stillBlocked) {
            await this.prisma.conversation.updateMany({
                where: this.pair(conversation),
                data: { status: "active" },
            });
            this.events.publish({
                type: "conversation.unblocked",
                conversationId,
                userIds: [conversation.buyerId, conversation.sellerId],
                data: {},
            });
        }
        return { blocked: stillBlocked, status: stillBlocked ? "blocked" : "active" };
    }

    /** Files a user report through the shared moderation queue (module D). */
    async report(
        userId: string,
        conversationId: string,
        input: ReportConversationInput,
    ) {
        const conversation = await this.mine(userId, conversationId);
        const otherId = this.other(conversation, userId);
        if (input.messageId) {
            const message = await this.prisma.message.findFirst({
                where: { id: input.messageId, conversationId },
                select: { senderId: true },
            });
            if (!message) throw new NotFoundException("Message not found");
            if (message.senderId === userId)
                throw new BadRequestException("Không thể báo cáo tin nhắn của chính bạn");
        }
        // The evidence is linked by id (reports.conversation_id / message_id),
        // so moderators read the actual thread rather than a copied quote.
        return this.moderation.createReport(
            userId,
            {
                targetType: "user",
                targetId: otherId,
                reasonCode: input.reasonCode,
                description: input.description,
            },
            { conversationId, messageId: input.messageId ?? null },
        );
    }
}
