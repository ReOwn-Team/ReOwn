import { HttpException, UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { PasswordService } from "../../../src/services/password.service";
import { UsersService } from "../../../src/services/users.service";

const hash = "stored-hash";
const fp = createHash("sha256").update(hash).digest("hex");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mock = <T extends (...args: any[]) => any>(impl: T) => jest.fn<(...args: any[]) => any>(impl as never);
function usersWith(row: Record<string, unknown> | null) {
    const tx = {
        user: {
            findUnique: mock(async () => row),
            updateMany: mock(async () => ({ count: 1 })),
        },
        session: { updateMany: mock(async () => ({ count: 2 })) },
    };
    const prisma = {
        user: { findUnique: mock(async () => row) },
        $transaction: mock(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const passwords = {
        hash: mock(async () => "new-hash"),
        verify: mock(async (p: string) => p === "current password"),
    };
    const sessions = {
        revokeAllForUser: mock(async (...a: unknown[]) => {
            await tx.session.updateMany();
            return a.length;
        }),
    };
    const users = new UsersService(prisma as never, passwords as never, {} as never, sessions as never);
    return { users, tx, prisma, passwords, sessions };
}
const row = { email: "alice@example.com", status: "active", passwordHash: hash };

describe("UsersService password operations", () => {
    it("reset: swaps the hash compare-and-set and revokes ALL families", async () => {
        const t = usersWith(row);
        await expect(
            t.users.resetPassword("u1", row.email, fp, "a brand new passphrase"),
        ).resolves.toBe(row.email);
        expect(t.tx.user.updateMany).toHaveBeenCalledWith({
            where: { id: "u1", passwordHash: hash },
            data: { passwordHash: "new-hash" },
        });
        expect(t.sessions.revokeAllForUser).toHaveBeenCalledWith("u1", undefined, t.tx);
    });
    it("reset: refuses when the password changed since the code was issued", async () => {
        const t = usersWith({ ...row, passwordHash: "other" });
        await expect(
            t.users.resetPassword("u1", row.email, fp, "a brand new passphrase"),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.tx.user.updateMany).not.toHaveBeenCalled();
        expect(t.sessions.revokeAllForUser).not.toHaveBeenCalled();
    });
    it("reset: refuses a disabled account", async () => {
        const t = usersWith({ ...row, status: "banned" });
        await expect(
            t.users.resetPassword("u1", row.email, fp, "a brand new passphrase"),
        ).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it("reset: a lost compare-and-set race aborts without revoking", async () => {
        const t = usersWith(row);
        t.tx.user.updateMany.mockResolvedValueOnce({ count: 0 });
        await expect(
            t.users.resetPassword("u1", row.email, fp, "a brand new passphrase"),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.sessions.revokeAllForUser).not.toHaveBeenCalled();
    });
    it("change: wrong current password gives 422 and touches nothing", async () => {
        const t = usersWith(row);
        await expect(
            t.users.changePassword("u1", "fam", "wrong", "a brand new passphrase"),
        ).rejects.toMatchObject({ status: 422 });
        expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });
    it("change: keeps only the caller's family and revokes the others", async () => {
        const t = usersWith(row);
        await t.users.changePassword("u1", "fam-1", "current password", "a brand new passphrase");
        expect(t.sessions.revokeAllForUser).toHaveBeenCalledWith("u1", "fam-1", t.tx);
    });
    it("findResetTarget: null for unknown or inactive, fingerprint (never the hash) otherwise", async () => {
        expect(await usersWith(null).users.findResetTarget("x@y.co")).toBeNull();
        expect(await usersWith({ ...row, id: "u1", status: "banned" }).users.findResetTarget("x@y.co")).toBeNull();
        const found = await usersWith({ ...row, id: "u1" }).users.findResetTarget(row.email);
        expect(found).toEqual({ id: "u1", email: row.email, fingerprint: fp });
    });
});

describe("PasswordService", () => {
    type M = ReturnType<typeof mock>;
    let attempts: Record<"reserve" | "release" | "clear", M>;
    let mail: { sendPasswordChanged: M };
    let events: { publish: M };
    let users: { changePassword: M };
    let service: PasswordService;
    const dto = { currentPassword: "current password", newPassword: "a brand new passphrase" };
    beforeEach(() => {
        attempts = { reserve: mock(async () => {}), release: mock(async () => {}), clear: mock(async () => {}) };
        events = { publish: mock(() => {}) };
        mail = { sendPasswordChanged: mock(async () => {}) };
        users = { changePassword: mock(async () => "alice@example.com") };
        service = new PasswordService(users as never, mail as never, attempts as never, events as never);
    });
    it("clears the failure counter and mails the notice on success", async () => {
        await service.change("u1", "fam", dto);
        expect(users.changePassword).toHaveBeenCalledWith("u1", "fam", dto.currentPassword, dto.newPassword);
        expect(attempts.clear).toHaveBeenCalledWith("u1");
        expect(events.publish).toHaveBeenCalledWith({ userId: "u1", keepFamilyId: "fam" });
        expect(mail.sendPasswordChanged).toHaveBeenCalledWith("alice@example.com", expect.any(String));
    });
    it("counts only wrong-current-password failures", async () => {
        users.changePassword.mockRejectedValueOnce(new HttpException("x", 422));
        await expect(service.change("u1", "fam", dto)).rejects.toBeInstanceOf(HttpException);
        expect(attempts.release).not.toHaveBeenCalled();
        users.changePassword.mockRejectedValueOnce(new UnauthorizedException());
        await expect(service.change("u1", "fam", dto)).rejects.toBeInstanceOf(UnauthorizedException);
        expect(attempts.release).toHaveBeenCalledWith("u1");
        expect(events.publish).not.toHaveBeenCalled();
        expect(mail.sendPasswordChanged).not.toHaveBeenCalled();
    });
    it("blocks before verifying when the account is throttled", async () => {
        attempts.reserve.mockRejectedValueOnce(new HttpException("slow down", 429));
        await expect(service.change("u1", "fam", dto)).rejects.toMatchObject({ status: 429 });
        expect(users.changePassword).not.toHaveBeenCalled();
    });
    it("does not fail the change when the notice cannot be sent", async () => {
        mail.sendPasswordChanged.mockRejectedValueOnce(new Error("down"));
        await expect(service.change("u1", "fam", dto)).resolves.toBeUndefined();
    });
});
