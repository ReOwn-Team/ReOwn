import { createECDH } from "node:crypto";
import * as webPush from "web-push";
import { PushService } from "../../../src/push/push.service";
import {
    isAllowedEndpoint,
    pushSubscriptionSchema,
} from "../../../src/push/push.schemas";
import { PrismaService } from "../../../src/prisma/prisma.service";

jest.mock("web-push", () => ({ sendNotification: jest.fn() }));
const endpoint = "https://fcm.googleapis.com/fcm/send/token";
const key = createECDH("prime256v1");
key.generateKeys();
const input = {
    endpoint,
    keys: {
        p256dh: key.getPublicKey().toString("base64url"),
        auth: Buffer.alloc(16).toString("base64url"),
    },
};
const userId = "11111111-1111-4111-8111-111111111111";

describe("push security", () => {
    it("allows only canonical official HTTPS hosts", () => {
        for (const url of [
            endpoint,
            "https://updates.push.services.mozilla.com/wpush/v2/token",
            "https://web.push.apple.com/token",
        ])
            expect(isAllowedEndpoint(url)).toBe(true);
        for (const url of [
            "http://fcm.googleapis.com/token",
            "https://fcm.googleapis.com.evil.test/token",
            "https://fcm.googleapis.com@evil.test/token",
            "https://127.0.0.1/token",
            "https://fcm.googleapis.com:444/token",
            "https://fcm.googleapis.com/token#fragment",
        ])
            expect(isAllowedEndpoint(url)).toBe(false);
    });
    it("strictly validates keys and objects", () => {
        expect(pushSubscriptionSchema.safeParse(input).success).toBe(true);
        expect(
            pushSubscriptionSchema.safeParse({ ...input, extra: true }).success,
        ).toBe(false);
        expect(
            pushSubscriptionSchema.safeParse({
                ...input,
                keys: { ...input.keys, auth: "invalid" },
            }).success,
        ).toBe(false);
        expect(
            pushSubscriptionSchema.safeParse({
                ...input,
                keys: {
                    ...input.keys,
                    p256dh: Buffer.alloc(65).toString("base64url"),
                },
            }).success,
        ).toBe(false);
    });
    it("enforces ownership and the cap under a user row lock", async () => {
        const tx = {
            $queryRaw: jest.fn(),
            pushSubscription: {
                findUnique: jest.fn().mockResolvedValue({ userId: "other" }),
                count: jest.fn().mockResolvedValue(10),
                create: jest.fn(),
            },
        };
        const prisma = { $transaction: jest.fn(async (fn) => fn(tx)) };
        const service = new PushService(prisma as unknown as PrismaService);
        await expect(service.subscribe(userId, input)).rejects.toThrow(
            "Subscription unavailable",
        );
        tx.pushSubscription.findUnique.mockResolvedValue(null);
        await expect(service.subscribe(userId, input)).rejects.toThrow(
            "Subscription limit reached",
        );
        expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
        expect(tx.pushSubscription.create).not.toHaveBeenCalled();
    });
    it("deletes only the current user's subscription", async () => {
        const deleteMany = jest.fn();
        const service = new PushService({
            pushSubscription: { deleteMany },
        } as unknown as PrismaService);
        await service.unsubscribe(userId, endpoint);
        expect(deleteMany).toHaveBeenCalledWith({
            where: { userId, endpointHash: expect.any(String) },
        });
    });
    it("fails closed without configuration and rechecks endpoints before sending", async () => {
        const original = { ...process.env };
        const findMany = jest
            .fn()
            .mockResolvedValue([
                {
                    ...input,
                    ...input.keys,
                    endpoint: "https://evil.test/token",
                },
            ]);
        const service = new PushService({
            pushSubscription: { findMany },
        } as unknown as PrismaService);
        try {
            delete process.env.VAPID_PRIVATE_KEY;
            await service.notifyReview(userId);
            expect(findMany).not.toHaveBeenCalled();
            Object.assign(process.env, {
                VAPID_PUBLIC_KEY: "key",
                VAPID_PRIVATE_KEY: "key",
                VAPID_SUBJECT: "mailto:admin@example.test",
            });
            await service.notifyReview(userId);
            expect(webPush.sendNotification).not.toHaveBeenCalled();
        } finally {
            process.env = original;
        }
    });
    it("contains no sensitive content and suppresses transport failures", async () => {
        const original = { ...process.env };
        Object.assign(process.env, {
            VAPID_PUBLIC_KEY: "key",
            VAPID_PRIVATE_KEY: "key",
            VAPID_SUBJECT: "mailto:admin@example.test",
        });
        const send = webPush.sendNotification as jest.Mock;
        send.mockRejectedValueOnce(new Error("secret endpoint"));
        const service = new PushService({
            pushSubscription: {
                findMany: jest
                    .fn()
                    .mockResolvedValue([{ ...input.keys, endpoint }]),
            },
        } as unknown as PrismaService);
        try {
            await expect(service.notifyReview(userId)).resolves.toBeUndefined();
            expect(send.mock.calls[0][1]).toBe(
                JSON.stringify({ url: "/listings" }),
            );
        } finally {
            process.env = original;
        }
    });
});
