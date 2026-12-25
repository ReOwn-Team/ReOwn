import { ConflictException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { describe, expect, it, jest } from "@jest/globals";
import { AccountService } from "../../../src/services/account.service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mock = (impl: (...a: any[]) => any) => jest.fn<(...a: any[]) => any>(impl);

function setup(opts: {
    user?: Record<string, unknown> | null;
    open?: number;
    valid?: boolean;
    locked?: Record<string, unknown>;
    messages?: unknown[];
    reports?: unknown[];
    pendingKyc?: unknown[];
    rows?: Record<string, unknown[]>;
} = {}) {
    const user = opts.user === undefined ? { passwordHash: "h", status: "active" } : opts.user;
    const del = () => ({ deleteMany: mock(async () => ({ count: 1 })) });
    const tx = {
        $queryRaw: mock(async () => [
            { status: "active", password_hash: "h", avatar_key: null, ...opts.locked },
        ]),
        report: { findMany: mock(async () => opts.reports ?? []) },
        storageDeletion: { createMany: mock(async () => ({})) },
        kycSubmission: {
            findMany: mock(async () => opts.pendingKyc ?? []),
            updateMany: mock(async () => ({})),
        },
        kycAsset: del(),
        auditLog: { create: mock(async () => ({})) },
        order: { count: mock(async () => opts.open ?? 0) },
        product: { updateMany: mock(async () => ({})) },
        message: {
            findMany: mock(async () => opts.messages ?? []),
            updateMany: mock(async () => ({})),
        },
        favorite: del(), address: del(), pushSubscription: del(),
        notification: del(), savedSearch: del(), block: del(),
        user: { update: mock(async () => ({})) },
    };
    const found = (name = "") => mock(async () => opts.rows?.[name] ?? []);
    const prisma = {
        user: { findUnique: mock(async () => user) },
        address: { findMany: found() }, favorite: { findMany: found() },
        product: { findMany: found() }, order: { findMany: mock(async (a: { where: { buyerId?: string } }) =>
            opts.rows?.[a.where.buyerId ? "bought" : "sold"] ?? []) },
        review: { findMany: found() }, report: { findMany: found() },
        message: { findMany: found() }, notification: { findMany: found() },
        savedSearch: { findMany: found() }, block: { findMany: found() },
        $transaction: mock(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const passwords = { verify: mock(async () => opts.valid ?? true) };
    const sessions = { revokeAllForUser: mock(async () => 1) };
    const attempts = {
        reserve: mock(async () => undefined),
        release: mock(async () => undefined),
        clear: mock(async () => undefined),
    };
    const events = { publish: mock(() => undefined) };
    const service = new AccountService(
        prisma as never, passwords as never, sessions as never, attempts as never, events as never,
    );
    return { service, prisma, tx, sessions, attempts, events, passwords };
}

describe("AccountService.deleteAccount", () => {
    it("rejects a wrong password, keeps the attempt counted and changes nothing", async () => {
        const t = setup({ valid: false });
        await expect(t.service.deleteAccount("u1", "bad")).rejects.toBeInstanceOf(UnprocessableEntityException);
        expect(t.attempts.reserve).toHaveBeenCalledWith("u1");
        expect(t.attempts.release).not.toHaveBeenCalled();
        expect(t.attempts.clear).not.toHaveBeenCalled();
        expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });
    it("refuses while orders are open", async () => {
        const t = setup({ open: 1 });
        await expect(t.service.deleteAccount("u1", "pw")).rejects.toBeInstanceOf(ConflictException);
        expect(t.tx.user.update).not.toHaveBeenCalled();
    });
    it("rejects an already deleted account", async () => {
        const t = setup({ user: { passwordHash: "x", status: "deleted" } });
        await expect(t.service.deleteAccount("u1", "pw")).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it("anonymises the user, erases personal rows and revokes every session", async () => {
        const t = setup();
        await t.service.deleteAccount("u1", "pw");
        const data = t.tx.user.update.mock.calls[0][0].data;
        expect(data).toMatchObject({ status: "deleted", avatarKey: null, emailVerified: 0, phoneVerified: 0 });
        expect(data.email).toBe("deleted+u1@deleted.invalid");
        expect(data.passwordHash.startsWith("!")).toBe(true);
        expect(t.tx.address.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
        expect(t.tx.product.updateMany).toHaveBeenCalled();
        expect(t.sessions.revokeAllForUser).toHaveBeenCalledWith("u1", undefined, t.tx);
    });
});

describe("AccountService.deleteAccount safeguards", () => {
    it("takes an attempt before checking the password", async () => {
        const t = setup();
        t.attempts.reserve.mockRejectedValueOnce(new Error("limited"));
        await expect(t.service.deleteAccount("u1", "pw")).rejects.toThrow("limited");
        expect(t.passwords.verify).not.toHaveBeenCalled();
    });
    it("returns the attempt when the check cannot be completed", async () => {
        const t = setup();
        t.passwords.verify.mockRejectedValueOnce(new Error("busy"));
        await expect(t.service.deleteAccount("u1", "pw")).rejects.toThrow("busy");
        expect(t.attempts.release).toHaveBeenCalledWith("u1");
    });
    it("locks the user before counting open orders", async () => {
        const t = setup();
        await t.service.deleteAccount("u1", "pw");
        const sql = (t.tx.$queryRaw.mock.calls[0][0] as string[]).join("?");
        expect(sql).toContain("FOR UPDATE");
        expect(t.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            t.tx.order.count.mock.invocationCallOrder[0],
        );
    });
    it.each([{ status: "deleted" }, { password_hash: "changed" }])(
        "stops when the account changed meanwhile (%p)",
        async (locked) => {
            const t = setup({ locked });
            await expect(t.service.deleteAccount("u1", "pw")).rejects.toBeInstanceOf(UnauthorizedException);
            expect(t.tx.user.update).not.toHaveBeenCalled();
            expect(t.events.publish).not.toHaveBeenCalled();
        },
    );
    it("records the deletion date, voids identity checks in progress and announces the end of sessions", async () => {
        const t = setup();
        await t.service.deleteAccount("u1", "pw");
        const data = t.tx.user.update.mock.calls[0][0].data;
        expect(data.deletedAt).toBeInstanceOf(Date);
        expect(data.kycGeneration).toEqual({ increment: 1 });
        expect(t.events.publish).toHaveBeenCalledWith({ userId: "u1" });
    });
    it("queues chat images and the avatar for removal from storage", async () => {
        const t = setup({
            locked: { avatar_key: "r2:avatars/a.webp" },
            messages: [{ id: "m1", imageKeys: ["r2:chat/b.webp"] }],
        });
        await t.service.deleteAccount("u1", "pw");
        const queued = t.tx.storageDeletion.createMany.mock.calls.flatMap(
            (call) => call[0].data.map((row: { objectKey: string }) => row.objectKey),
        );
        expect(queued).toEqual(["r2:chat/b.webp", "r2:avatars/a.webp"]);
        expect(t.tx.message.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ["m1"] } },
            data: { body: "", imageKeys: [] },
        });
    });
    it("keeps the threads that are report evidence", async () => {
        const t = setup({
            reports: [{ conversationId: "c1", reporterId: "u2", reportedUserId: "u1", productId: null, product: null }],
        });
        await t.service.deleteAccount("u1", "pw");
        expect(t.tx.message.findMany.mock.calls[0][0].where.conversation).toEqual({
            NOT: { OR: [{ id: "c1" }] },
        });
    });
    it("withdraws a pending identity check but leaves a verified one", async () => {
        const t = setup({ pendingKyc: [{ id: "k1" }] });
        await t.service.deleteAccount("u1", "pw");
        expect(t.tx.kycSubmission.findMany.mock.calls[0][0].where).toEqual({ userId: "u1", status: "needs_review" });
        expect(t.tx.kycAsset.deleteMany).toHaveBeenCalledWith({ where: { submissionId: { in: ["k1"] } } });
        expect(t.tx.kycSubmission.updateMany.mock.calls[0][0].data).toMatchObject({ status: "withdrawn", studentIdHmac: "" });
    });
});

describe("AccountService.exportData", () => {
    const account = { id: "u1", status: "active" };
    it("exports sales without buyer details and received reviews without private fields", async () => {
        const t = setup({ user: account });
        await t.service.exportData("u1");
        const calls = t.prisma.order.findMany.mock.calls as unknown as Array<[{ where: { sellerId?: string }; select?: Record<string, boolean> }]>;
        const select = calls.find(([a]) => a.where.sellerId)![0].select!;
        for (const field of [
            "buyerId", "recipientName", "recipientPhone", "deliveryAddress",
            "meetupLocation", "buyerNote", "idempotencyKey", "cancellationReason", "cancelledById",
        ])
            expect(select[field]).toBeUndefined();
        expect(select.orderCode).toBe(true);
        const review = t.prisma.review.findMany.mock.calls.map((c) => (c as unknown as [{ where: object; select?: object }])[0])
            .find((a) => "revieweeId" in a.where)!;
        expect(Object.keys(review.select!)).toEqual(["id", "rating", "comment", "createdAt"]);
    });
    it("drops administrator notes from purchases", async () => {
        const t = setup({
            user: account,
            rows: { bought: [{ id: "o1", cancellationReason: "admin: note" }, { id: "o2", cancellationReason: "changed my mind" }] },
        });
        const out = await t.service.exportData("u1");
        expect(out.orders).toEqual([
            { id: "o1", cancellationReason: null },
            { id: "o2", cancellationReason: "changed my mind" },
        ]);
    });
    it("says when a section reached the export limit", async () => {
        expect((await setup({ user: account }).service.exportData("u1")).truncated).toBe(false);
        const t = setup({ user: account, rows: { bought: Array.from({ length: 5000 }, () => ({})) } });
        expect((await t.service.exportData("u1")).truncated).toBe(true);
    });
    it("never returns the password hash and scopes every query to the caller", async () => {
        const t = setup({ user: { id: "u1", status: "active", email: "a@b.c" } });
        const out = await t.service.exportData("u1");
        expect(JSON.stringify(out)).not.toContain("passwordHash");
        const select = t.prisma.user.findUnique.mock.calls[0][0].select;
        expect(select.passwordHash).toBeUndefined();
        expect(t.prisma.address.findMany.mock.calls[0][0].where).toEqual({ userId: "u1" });
        expect(t.prisma.message.findMany.mock.calls[0][0].where).toEqual({ senderId: "u1" });
        expect(out.profile).toBeDefined();
    });
});
