import { ConflictException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { describe, expect, it, jest } from "@jest/globals";
import { AccountService } from "../../../src/services/account.service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mock = (impl: (...a: any[]) => any) => jest.fn<(...a: any[]) => any>(impl);

function setup(opts: { user?: Record<string, unknown> | null; open?: number; valid?: boolean } = {}) {
    const user = opts.user === undefined ? { passwordHash: "h", status: "active" } : opts.user;
    const del = () => ({ deleteMany: mock(async () => ({ count: 1 })) });
    const tx = {
        order: { count: mock(async () => opts.open ?? 0) },
        product: { updateMany: mock(async () => ({})) },
        message: { updateMany: mock(async () => ({})) },
        favorite: del(), address: del(), pushSubscription: del(),
        notification: del(), savedSearch: del(), block: del(),
        user: { update: mock(async () => ({})) },
    };
    const found = () => mock(async () => []);
    const prisma = {
        user: { findUnique: mock(async () => user) },
        address: { findMany: found() }, favorite: { findMany: found() },
        product: { findMany: found() }, order: { findMany: found() },
        review: { findMany: found() }, report: { findMany: found() },
        message: { findMany: found() }, notification: { findMany: found() },
        savedSearch: { findMany: found() }, block: { findMany: found() },
        $transaction: mock(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const passwords = { verify: mock(async () => opts.valid ?? true) };
    const sessions = { revokeAllForUser: mock(async () => 1) };
    const attempts = {
        assertAllowed: mock(async () => undefined),
        recordFailure: mock(async () => undefined),
        clear: mock(async () => undefined),
    };
    const service = new AccountService(prisma as never, passwords as never, sessions as never, attempts as never);
    return { service, prisma, tx, sessions, attempts };
}

describe("AccountService.deleteAccount", () => {
    it("rejects a wrong password, records the failure and changes nothing", async () => {
        const t = setup({ valid: false });
        await expect(t.service.deleteAccount("u1", "bad")).rejects.toBeInstanceOf(UnprocessableEntityException);
        expect(t.attempts.recordFailure).toHaveBeenCalledWith("u1");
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

describe("AccountService.exportData", () => {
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
