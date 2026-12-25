import "reflect-metadata";
import {
    BadRequestException,
    ForbiddenException,
    HttpException,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { ChatEventsService } from "../../../src/chat/chat-events.service";
import { ChatRateLimiter } from "../../../src/chat/chat-rate-limiter";
import { ChatService } from "../../../src/chat/chat.service";

const BUYER = "11111111-1111-4111-8111-111111111111";
const SELLER = "22222222-2222-4222-8222-222222222222";
const STRANGER = "99999999-9999-4999-8999-999999999999";
const PRODUCT = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";

const conversationRow = (over: Record<string, unknown> = {}) => ({
    id: CONV,
    productId: PRODUCT,
    buyerId: BUYER,
    sellerId: SELLER,
    status: "active",
    lastMessageAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    product: { id: PRODUCT, slug: "may-anh-abc12345", title: "May anh", images: [] },
    buyer: { id: BUYER, displayName: "An" },
    seller: { id: SELLER, displayName: "Binh" },
    ...over,
});
const messageRow = (over: Record<string, unknown> = {}) => ({
    id: MSG,
    conversationId: CONV,
    senderId: BUYER,
    body: "xin chao",
    imageKeys: [] as string[],
    readAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...over,
});

function setup() {
    const participants = (where: any) =>
        where.OR?.some(
            (c: any) => c.buyerId === where.__user || c.sellerId === where.__user,
        );
    void participants;
    const prisma: any = {
        conversation: {
            findFirst: jest.fn(async ({ where }: any) =>
                // Emulates the participant filter the service must send.
                where.OR?.some(
                    (c: any) => c.buyerId === BUYER || c.sellerId === BUYER,
                ) && where.id === CONV
                    ? conversationRow()
                    : null,
            ),
            findMany: jest.fn().mockResolvedValue([]),
            upsert: jest.fn().mockResolvedValue(conversationRow()),
            update: jest.fn().mockResolvedValue({}),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        message: {
            create: jest.fn().mockResolvedValue(messageRow()),
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            groupBy: jest.fn().mockResolvedValue([]),
            count: jest.fn().mockResolvedValue(3),
            updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
        product: { findFirst: jest.fn() },
        order: { findFirst: jest.fn() },
        user: { findUnique: jest.fn().mockResolvedValue({ status: "active" }) },
        block: { findFirst: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    const moderation: any = {
        isBlockedEitherWay: jest.fn().mockResolvedValue(false),
        block: jest.fn().mockResolvedValue({ blocked: true }),
        unblock: jest.fn().mockResolvedValue({ blocked: false }),
        createReport: jest.fn().mockResolvedValue({ id: "r1" }),
    };
    const keywords: any = { assertAllowed: jest.fn().mockResolvedValue(undefined) };
    const events = new ChatEventsService({ enabled: false } as any);
    const published: any[] = [];
    events.subscribe((e) => published.push(e));
    const images: any = {
        store: jest.fn().mockResolvedValue("r2:chat/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp"),
        discard: jest.fn(async (keys: string[]) => keys.length),
        read: jest.fn().mockResolvedValue(Buffer.from("img")),
    };
    const limiter = new ChatRateLimiter();
    const service = new ChatService(prisma, moderation, keywords, events, limiter, images);
    return { service, prisma, moderation, keywords, events, published, images, limiter };
}

describe("ChatService access control (IDOR)", () => {
    it.each([
        ["get", (s: ChatService) => s.get(STRANGER, CONV)],
        ["messages", (s: ChatService) => s.messages(STRANGER, CONV, {})],
        ["send", (s: ChatService) => s.send(STRANGER, CONV, "hi")],
        ["markRead", (s: ChatService) => s.markRead(STRANGER, CONV)],
        ["image", (s: ChatService) => s.image(STRANGER, CONV, MSG, 0)],
        ["block", (s: ChatService) => s.block(STRANGER, CONV)],
        ["unblock", (s: ChatService) => s.unblock(STRANGER, CONV)],
        [
            "report",
            (s: ChatService) =>
                s.report(STRANGER, CONV, { reasonCode: "scam", description: "" }),
        ],
    ])("%s returns 404 to a non-participant and touches nothing", async (_n, call) => {
        const ctx = setup();
        // A stranger id never matches the participant filter the service builds.
        ctx.prisma.conversation.findFirst.mockImplementation(async ({ where }: any) =>
            where.OR.some((c: any) => c.buyerId === STRANGER || c.sellerId === STRANGER)
                ? null
                : conversationRow(),
        );
        await expect(call(ctx.service)).rejects.toBeInstanceOf(NotFoundException);
        expect(ctx.prisma.message.create).not.toHaveBeenCalled();
        expect(ctx.prisma.message.updateMany).not.toHaveBeenCalled();
        expect(ctx.moderation.block).not.toHaveBeenCalled();
        expect(ctx.published).toHaveLength(0);
    });

    it("scopes the lookup by both parties of the conversation", async () => {
        const { service, prisma } = setup();
        await service.get(BUYER, CONV);
        expect(prisma.conversation.findFirst.mock.calls[0][0].where).toEqual({
            id: CONV,
            OR: [{ buyerId: BUYER }, { sellerId: BUYER }],
        });
    });

    it("rejects a message cursor from another conversation", async () => {
        const { service, prisma } = setup();
        prisma.message.findFirst.mockResolvedValue(null);
        await expect(
            service.messages(BUYER, CONV, { cursor: MSG }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("only serves an image index that exists on a message of the conversation", async () => {
        const { service, prisma, images } = setup();
        prisma.message.findFirst.mockResolvedValue({ imageKeys: [] });
        await expect(service.image(BUYER, CONV, MSG, 0)).rejects.toBeInstanceOf(
            NotFoundException,
        );
        prisma.message.findFirst.mockResolvedValue({ imageKeys: ["r2:k"] });
        await service.image(BUYER, CONV, MSG, 0);
        expect(images.read).toHaveBeenCalledWith("r2:k");
        expect(prisma.message.findFirst.mock.calls[1][0].where).toEqual({
            id: MSG,
            conversationId: CONV,
        });
    });
});

describe("ChatService.open", () => {
    it("refuses chatting with yourself (own listing)", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: BUYER });
        await expect(
            service.open(BUYER, { productId: PRODUCT }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.conversation.upsert).not.toHaveBeenCalled();
    });

    it("hides unpublished products (404)", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue(null);
        await expect(
            service.open(BUYER, { productId: PRODUCT }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.product.findFirst.mock.calls[0][0].where).toMatchObject({
            status: "published",
            deletedAt: null,
        });
    });

    it("refuses when either side blocked the other", async () => {
        const { service, prisma, moderation } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: SELLER });
        moderation.isBlockedEitherWay.mockResolvedValue(true);
        await expect(
            service.open(BUYER, { productId: PRODUCT }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(moderation.isBlockedEitherWay).toHaveBeenCalledWith(BUYER, SELLER);
    });

    it("creates or reuses one conversation per product and buyer", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: SELLER });
        const result = await service.open(BUYER, { productId: PRODUCT });
        expect(prisma.conversation.upsert.mock.calls[0][0]).toMatchObject({
            where: { productId_buyerId: { productId: PRODUCT, buyerId: BUYER } },
            create: { productId: PRODUCT, buyerId: BUYER, sellerId: SELLER },
            update: {},
        });
        expect(result).toMatchObject({ id: CONV, role: "buyer" });
    });

    it("lets a seller message only someone who ordered the listing", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: SELLER });
        prisma.order.findFirst.mockResolvedValue(null);
        await expect(
            service.open(SELLER, { productId: PRODUCT, buyerId: BUYER }),
        ).rejects.toBeInstanceOf(NotFoundException);
        prisma.order.findFirst.mockResolvedValue({ id: "o1" });
        await service.open(SELLER, { productId: PRODUCT, buyerId: BUYER });
        expect(prisma.conversation.upsert.mock.calls[0][0].create).toEqual({
            productId: PRODUCT,
            buyerId: BUYER,
            sellerId: SELLER,
        });
    });

    it("does not let a non-seller use the seller path", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: SELLER });
        await expect(
            service.open(STRANGER, { productId: PRODUCT, buyerId: BUYER }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.conversation.upsert).not.toHaveBeenCalled();
    });
});

describe("ChatService.send", () => {
    it("stores the message, bumps the conversation and notifies only the two parties", async () => {
        const { service, prisma, published } = setup();
        const result = await service.send(BUYER, CONV, "xin chao");
        expect(prisma.message.create.mock.calls[0][0].data).toEqual({
            conversationId: CONV,
            senderId: BUYER,
            body: "xin chao",
            imageKeys: [],
        });
        expect(prisma.conversation.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: CONV } }),
        );
        expect(published).toHaveLength(1);
        expect(published[0]).toMatchObject({
            type: "message.created",
            conversationId: CONV,
            userIds: [BUYER, SELLER],
        });
        expect(result.images).toEqual([]);
    });

    it("rejects banned keywords without storing", async () => {
        const { service, prisma, keywords } = setup();
        keywords.assertAllowed.mockRejectedValue(new UnprocessableEntityException());
        await expect(service.send(BUYER, CONV, "xxx")).rejects.toBeInstanceOf(
            UnprocessableEntityException,
        );
        expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it("refuses a blocked conversation and a block in either direction", async () => {
        const { service, prisma, moderation } = setup();
        prisma.conversation.findFirst.mockResolvedValueOnce(
            conversationRow({ status: "blocked" }),
        );
        await expect(service.send(BUYER, CONV, "hi")).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        moderation.isBlockedEitherWay.mockResolvedValue(true);
        await expect(service.send(BUYER, CONV, "hi")).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it("flags scam signals for the recipient but does not block", async () => {
        const { service, prisma } = setup();
        prisma.message.create.mockResolvedValue(
            messageRow({ body: "chuyen khoan stk 0123456789 qua https://evil.example.com" }),
        );
        const result = await service.send(BUYER, CONV, "x");
        expect(result.scamSignals).toEqual(["external_link", "bank_account"]);
    });

    it("rate limits per conversation and per user with 429", async () => {
        const { service } = setup();
        for (let i = 0; i < 15; i++) await service.send(BUYER, CONV, `m${i}`);
        const error = await service.send(BUYER, CONV, "one more").catch((e) => e);
        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(429);
    });

    it("limits per user across conversations", () => {
        const limiter = new ChatRateLimiter();
        for (let i = 0; i < 40; i++) limiter.hit("user:a", 40, 60_000, 1000);
        expect(() => limiter.hit("user:a", 40, 60_000, 1000)).toThrow(HttpException);
        expect(() => limiter.hit("user:b", 40, 60_000, 1000)).not.toThrow();
        // New window after expiry.
        expect(() => limiter.hit("user:a", 40, 60_000, 62_000)).not.toThrow();
    });

    it("discards an uploaded image when the message cannot be created", async () => {
        const { service, prisma, images } = setup();
        prisma.message.create.mockRejectedValue(new Error("db down"));
        await expect(
            service.sendWithImage(BUYER, CONV, "", Buffer.from("x")),
        ).rejects.toThrow("db down");
        expect(images.discard).toHaveBeenCalledWith([
            "r2:chat/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp",
        ]);
    });

    it("does not process an image for a blocked conversation", async () => {
        const { service, prisma, images } = setup();
        prisma.conversation.findFirst.mockResolvedValue(conversationRow({ status: "blocked" }));
        await expect(
            service.sendWithImage(BUYER, CONV, "", Buffer.from("x")),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(images.store).not.toHaveBeenCalled();
    });

    it("never exposes storage keys in the serialised message", async () => {
        const { service, prisma } = setup();
        prisma.message.create.mockResolvedValue(messageRow({ imageKeys: ["r2:products/secret.webp"] }));
        const result = await service.send(BUYER, CONV, "x");
        expect(JSON.stringify(result)).not.toContain("secret");
        expect(result.images[0].url).toBe(
            `/api/chat/conversations/${CONV}/messages/${MSG}/images/0`,
        );
    });
});

describe("ChatService read, list, block, report", () => {
    it("marks only the other party's messages as read and emits message.read", async () => {
        const { service, prisma, published } = setup();
        const result = await service.markRead(BUYER, CONV);
        expect(result).toEqual({ updated: 2 });
        expect(prisma.message.updateMany.mock.calls[0][0].where).toEqual({
            conversationId: CONV,
            senderId: { not: BUYER },
            readAt: null,
        });
        expect(published[0]).toMatchObject({ type: "message.read", userIds: [BUYER, SELLER] });
    });

    it("emits nothing when there was nothing to read", async () => {
        const { service, prisma, published } = setup();
        prisma.message.updateMany.mockResolvedValue({ count: 0 });
        await service.markRead(BUYER, CONV);
        expect(published).toHaveLength(0);
    });

    it("lists with unread counts and a keyset cursor", async () => {
        const { service, prisma } = setup();
        const at = new Date("2026-02-01T10:00:00.000Z");
        prisma.conversation.findMany.mockResolvedValue([
            conversationRow({ id: CONV, lastMessageAt: at }),
            conversationRow({ id: "66666666-6666-4666-8666-666666666666", lastMessageAt: at }),
        ]);
        prisma.message.groupBy.mockResolvedValue([
            { conversationId: CONV, _count: { _all: 4 } },
        ]);
        prisma.message.findFirst.mockResolvedValue(
            messageRow({ senderId: SELLER, body: "hello" }),
        );
        const page = await service.list(BUYER, { limit: 1 });
        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({ unreadCount: 4, lastMessage: { preview: "hello" } });
        expect(page.nextCursor).toBe(`${at.toISOString()}_${CONV}`);
        // Unread counts only the other party's unread messages.
        expect(prisma.message.groupBy.mock.calls[0][0].where).toMatchObject({
            senderId: { not: BUYER },
            readAt: null,
        });
        // The cursor is parsed back into a keyset filter.
        await service.list(BUYER, { cursor: page.nextCursor! });
        expect(JSON.stringify(prisma.conversation.findMany.mock.calls[1][0].where)).toContain(CONV);
        await expect(service.list(BUYER, { cursor: "garbage" })).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });

    it("counts unread across the caller's conversations only", async () => {
        const { service, prisma } = setup();
        expect(await service.unreadCount(BUYER)).toEqual({ unreadCount: 3 });
        expect(prisma.message.count.mock.calls[0][0].where.conversation).toEqual({
            OR: [{ buyerId: BUYER }, { sellerId: BUYER }],
        });
    });

    it("blocking uses the moderation service and flips the conversation to blocked", async () => {
        const { service, prisma, moderation, published } = setup();
        const result = await service.block(BUYER, CONV);
        expect(moderation.block).toHaveBeenCalledWith(BUYER, SELLER);
        expect(result).toMatchObject({ status: "blocked" });
        expect(published[0].type).toBe("conversation.blocked");
    });

    it("unblocking keeps the conversation blocked when the other side still blocks", async () => {
        const { service, prisma, moderation } = setup();
        moderation.isBlockedEitherWay.mockResolvedValue(true);
        expect(await service.unblock(BUYER, CONV)).toMatchObject({ status: "blocked" });
        expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
        moderation.isBlockedEitherWay.mockResolvedValue(false);
        expect(await service.unblock(BUYER, CONV)).toMatchObject({ status: "active" });
    });

    it("reports the other party through the shared moderation queue with evidence", async () => {
        const { service, prisma, moderation } = setup();
        prisma.message.findFirst.mockResolvedValue({ senderId: SELLER, body: "gui coc truoc" });
        await service.report(BUYER, CONV, {
            reasonCode: "scam",
            messageId: MSG,
            description: "doi chuyen khoan",
        });
        const [reporter, input, evidence] = moderation.createReport.mock.calls[0];
        expect(reporter).toBe(BUYER);
        expect(input).toEqual({
            targetType: "user",
            targetId: SELLER,
            reasonCode: "scam",
            description: "doi chuyen khoan",
        });
        expect(evidence).toEqual({ conversationId: CONV, messageId: MSG });
        expect(prisma.message.findFirst).toHaveBeenCalledWith({
            where: { id: MSG, conversationId: CONV },
            select: { senderId: true },
        });
    });

    it("links the conversation even when no single message is reported", async () => {
        const { service, prisma, moderation } = setup();
        await service.report(BUYER, CONV, { reasonCode: "harassment", description: "" });
        expect(prisma.message.findFirst).not.toHaveBeenCalled();
        const [, , evidence] = moderation.createReport.mock.calls[0];
        expect(evidence).toEqual({ conversationId: CONV, messageId: null });
    });

    it("404s a message id from another conversation", async () => {
        const { service, prisma, moderation } = setup();
        prisma.message.findFirst.mockResolvedValue(null);
        await expect(
            service.report(BUYER, CONV, { reasonCode: "scam", messageId: MSG, description: "" }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(moderation.createReport).not.toHaveBeenCalled();
    });

    it("does not let you report your own message", async () => {
        const { service, prisma, moderation } = setup();
        prisma.message.findFirst.mockResolvedValue({ senderId: BUYER, body: "x" });
        await expect(
            service.report(BUYER, CONV, { reasonCode: "other", messageId: MSG, description: "" }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(moderation.createReport).not.toHaveBeenCalled();
    });
});

describe("ChatEventsService", () => {
    it("exposes a message.created hook for future notifications and survives listener errors", () => {
        const events = new ChatEventsService({ enabled: false } as any);
        const hook = jest.fn();
        events.onMessageCreated(hook);
        events.subscribe(() => {
            throw new Error("boom");
        });
        const event = {
            type: "message.created" as const,
            conversationId: CONV,
            userIds: [BUYER, SELLER],
            data: {},
        };
        expect(() => events.publish(event)).not.toThrow();
        expect(hook).toHaveBeenCalledWith(event);
        events.publish({ ...event, type: "message.read" });
        expect(hook).toHaveBeenCalledTimes(1);
    });

    it("relays events from other instances through Redis and ignores its own", async () => {
        let relay: (raw: string) => void = () => {};
        const published: string[] = [];
        const redis: any = {
            enabled: true,
            subscribe: jest.fn(async (_c: string, handler: (m: string) => void) => {
                relay = handler;
                return async () => {};
            }),
            publish: jest.fn(async (_c: string, message: string) => {
                published.push(message);
            }),
        };
        const events = new ChatEventsService(redis);
        await events.onModuleInit();
        const seen: any[] = [];
        events.subscribe((e) => seen.push(e));
        const event = {
            type: "message.read" as const,
            conversationId: CONV,
            userIds: [BUYER, SELLER],
            data: { count: 1 },
        };
        events.publish(event);
        expect(seen).toHaveLength(1);
        // Our own broadcast comes back from Redis: not delivered twice.
        relay(published[0]);
        expect(seen).toHaveLength(1);
        // Another instance's event is delivered; malformed payloads are ignored.
        relay(JSON.stringify({ from: "other", event }));
        relay("not json");
        relay(JSON.stringify({ from: "other", event: { type: 1 } }));
        expect(seen).toHaveLength(2);
    });
});

describe("ChatService.deleteConversation (photo cleanup)", () => {
    const K1 = "r2:chat/11111111-1111-4111-8111-111111111111.webp";
    const K2 = "r2:chat/22222222-2222-4222-8222-222222222222.webp";

    it("deletes the rows first, then every distinct photo of the thread", async () => {
        const { service, prisma, images } = setup();
        prisma.message.findMany.mockResolvedValue([
            { imageKeys: [K1] },
            { imageKeys: [K2, K1] },
        ]);
        await expect(service.deleteConversation(CONV)).resolves.toEqual({
            deleted: true,
            imagesRemoved: 2,
        });
        expect(prisma.message.findMany).toHaveBeenCalledWith({
            where: { conversationId: CONV, imageKeys: { isEmpty: false } },
            select: { imageKeys: true },
        });
        expect(prisma.conversation.deleteMany).toHaveBeenCalledWith({ where: { id: CONV } });
        expect(images.discard).toHaveBeenCalledWith([K1, K2]);
        expect(prisma.conversation.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
            images.discard.mock.invocationCallOrder[0],
        );
    });

    it("touches no storage when the conversation is already gone", async () => {
        const { service, prisma, images } = setup();
        prisma.message.findMany.mockResolvedValue([{ imageKeys: [K1] }]);
        prisma.conversation.deleteMany.mockResolvedValue({ count: 0 });
        await expect(service.deleteConversation(CONV)).resolves.toEqual({
            deleted: false,
            imagesRemoved: 0,
        });
        expect(images.discard).not.toHaveBeenCalled();
    });

    it("keeps the deletion when removing photos fails", async () => {
        const { service, prisma, images } = setup();
        prisma.message.findMany.mockResolvedValue([{ imageKeys: [K1] }]);
        images.discard.mockResolvedValue(0);
        await expect(service.deleteConversation(CONV)).resolves.toEqual({
            deleted: true,
            imagesRemoved: 0,
        });
    });
});

describe("ChatService.open with a leftover blocked status", () => {
    it("reopens a conversation when no block remains", async () => {
        const { service, prisma } = setup();
        prisma.product.findFirst.mockResolvedValue({ id: PRODUCT, sellerId: SELLER });
        prisma.conversation.upsert.mockResolvedValue(conversationRow({ status: "blocked" }));
        await expect(service.open(BUYER, { productId: PRODUCT })).resolves.toMatchObject({
            status: "active",
        });
        expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
            where: { id: CONV, status: "blocked" },
            data: { status: "active" },
        });
    });
});
