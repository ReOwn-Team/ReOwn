import "reflect-metadata";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { ChatNotificationBridge } from "../../../src/notifications/chat-notification-bridge";
import { NotificationsService } from "../../../src/notifications/notifications.service";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONV = "44444444-4444-4444-8444-444444444444";
const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    userId: ME,
    type: "order_update",
    payload: { title: "t", body: "b", href: "/orders/1" },
    readAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...over,
});

function setup() {
    const notification = {
        create: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
        count: jest.fn().mockResolvedValue(4),
    };
    const prisma = { notification, user: { findUnique: jest.fn() } };
    return { prisma, notification, service: new NotificationsService(prisma as never) };
}

describe("NotificationsService", () => {
    it("never throws when storing fails", async () => {
        const { notification, service } = setup();
        notification.create.mockRejectedValue(new Error("db down"));
        notification.createMany.mockRejectedValue(new Error("db down"));
        const payload = { title: "a", body: "b", href: "/x" };
        await expect(service.notify(ME, "moderation", payload)).resolves.toBeUndefined();
        await expect(service.notifyMany([ME], "price_drop", payload)).resolves.toBeUndefined();
    });

    it("notifyMany de-duplicates recipients and skips empty lists", async () => {
        const { notification, service } = setup();
        const payload = { title: "a", body: "b", href: "/x" };
        await service.notifyMany([], "price_drop", payload);
        expect(notification.createMany).not.toHaveBeenCalled();
        await service.notifyMany([ME, ME, OTHER], "price_drop", payload);
        expect(notification.createMany.mock.calls[0][0].data).toHaveLength(2);
    });

    it("creates one message notification per conversation, then bumps the count", async () => {
        const { notification, service } = setup();
        notification.findFirst.mockResolvedValueOnce(null);
        await service.notifyMessage({
            recipientId: ME,
            conversationId: CONV,
            senderName: "An",
            preview: "xin chao",
        });
        expect(notification.create.mock.calls[0][0].data.payload).toMatchObject({
            count: 1,
            href: `/messages?c=${CONV}`,
        });
        notification.findFirst.mockResolvedValueOnce({ id: "n1", payload: { count: 2 } });
        await service.notifyMessage({
            recipientId: ME,
            conversationId: CONV,
            senderName: "An",
            preview: "tiep",
        });
        expect(notification.update.mock.calls[0][0].data.payload).toMatchObject({
            count: 3,
            body: "tiep",
        });
    });

    it("lists newest first with a next cursor and only for the caller", async () => {
        const { notification, service } = setup();
        notification.findMany.mockResolvedValue([row("a"), row("b"), row("c")]);
        const page = await service.list(ME, { limit: 2 });
        expect(page.items.map((i) => i.id)).toEqual(["a", "b"]);
        expect(page.nextCursor).toBe("b");
        expect(notification.findMany.mock.calls[0][0].where).toEqual({ userId: ME });
        expect(notification.findMany.mock.calls[0][0].take).toBe(3);
    });

    it("filters unread only and rejects a cursor owned by someone else", async () => {
        const { notification, service } = setup();
        notification.findMany.mockResolvedValue([]);
        await service.list(ME, { unreadOnly: true });
        expect(notification.findMany.mock.calls[0][0].where).toEqual({
            userId: ME,
            readAt: null,
        });
        notification.findFirst.mockResolvedValue(null);
        await expect(service.list(ME, { cursor: "x" })).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });

    it("counts unread and marks read scoped to the owner", async () => {
        const { notification, service } = setup();
        await expect(service.unreadCount(ME)).resolves.toEqual({ unreadCount: 4 });
        notification.findFirst.mockResolvedValue(null);
        await expect(service.markRead(ME, "n1")).rejects.toBeInstanceOf(NotFoundException);
        notification.findFirst.mockResolvedValue({ id: "n1" });
        await service.markRead(ME, "n1");
        expect(notification.updateMany.mock.calls[0][0].where).toMatchObject({
            id: "n1",
            userId: ME,
            readAt: null,
        });
        await expect(service.markAllRead(ME)).resolves.toEqual({ updated: 3 });
    });
});

describe("ChatNotificationBridge", () => {
    it("notifies only the recipient and previews text or images", async () => {
        const notifications = { notifyMessage: jest.fn().mockResolvedValue(undefined) };
        const prisma = {
            user: { findUnique: jest.fn().mockResolvedValue({ displayName: "An" }) },
        };
        const bridge = new ChatNotificationBridge({} as never, notifications as never, prisma as never);
        await bridge.handle({
            type: "message.created",
            conversationId: CONV,
            userIds: [ME, OTHER],
            data: { message: { senderId: ME, body: "  " } },
        });
        expect(notifications.notifyMessage).toHaveBeenCalledWith({
            recipientId: OTHER,
            conversationId: CONV,
            senderName: "An",
            preview: "Đã gửi một hình ảnh",
        });
    });
});
