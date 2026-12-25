import { createHash } from "node:crypto";
import {
    PasswordResetService,
    passwordResetConfirmSchema,
} from "../../../src/otp/password-reset.service";
import { otpEmail } from "../../../src/otp/otp-email.renderer";

describe("password reset", () => {
    const oldHash = "old-password-hash";
    let user: { id: string; status: string; passwordHash: string } | null;
    let record: any;
    let code: string;
    let service: PasswordResetService;
    let mail: any;
    let users: any;
    let store: any;

    beforeEach(() => {
        jest.useFakeTimers();
        process.env.OTP_SECRET = "s".repeat(32);
        user = { id: "user-1", status: "active", passwordHash: oldHash };
        record = undefined;
        code = "";
        store = {
            reserve: jest.fn(async (_key, value) => {
                record = value;
            }),
            activate: jest.fn(async () => {
                record.ready = true;
                return true;
            }),
            discard: jest.fn(async () => {
                record = undefined;
            }),
            consume: jest.fn(async (_key, digest) => {
                if (
                    !record?.ready ||
                    record.digest !== digest ||
                    !record.userId
                )
                    throw new Error("invalid");
                const result = record;
                record = undefined;
                return result;
            }),
        };
        mail = {
            assertConfigured: jest.fn(),
            send: jest.fn(async (_email, value) => {
                code = value;
            }),
        };
        users = {
            resetPassword: jest.fn(
                async (_id, _email, _password, fingerprint) => {
                    if (
                        !user ||
                        createHash("sha256")
                            .update(user.passwordHash)
                            .digest("hex") !== fingerprint
                    )
                        throw new Error("changed");
                },
            ),
        };
        const prisma = { user: { findUnique: jest.fn(async () => user) } };
        service = new PasswordResetService(store, mail, prisma as any, users);
    });
    afterEach(() => {
        jest.useRealTimers();
        delete process.env.OTP_SECRET;
    });
    async function request(email = " A@EXAMPLE.COM ") {
        const pending = service.request({ email });
        await jest.advanceTimersByTimeAsync(8500);
        await pending;
    }
    it("normalizes email, sends reset mail, consumes the code once and changes password", async () => {
        await request();
        expect(mail.send).toHaveBeenCalledWith(
            "a@example.com",
            expect.stringMatching(/^\d{6}$/),
            "password-reset",
            expect.any(String),
        );
        expect(record.fingerprint).toBe(
            createHash("sha256").update(oldHash).digest("hex"),
        );
        expect(JSON.stringify(record)).not.toContain(code);
        const input = {
            email: "a@example.com",
            code,
            newPassword: "new-password-123",
        };
        await service.confirm(input);
        expect(users.resetPassword).toHaveBeenCalledWith(
            "user-1",
            "a@example.com",
            "new-password-123",
            createHash("sha256").update(oldHash).digest("hex"),
        );
        await expect(service.confirm(input)).rejects.toThrow();
    });
    it("returns the same result for unknown or inactive accounts without mailing", async () => {
        user = null;
        await request();
        expect(mail.send).not.toHaveBeenCalled();
        expect(record.userId).toBeNull();
        user = { id: "u", status: "disabled", passwordHash: oldHash };
        await request("other@example.com");
        expect(mail.send).not.toHaveBeenCalled();
    });
    it("hides delivery failure and discards the pending code", async () => {
        mail.send.mockRejectedValue(new Error("delivery error"));
        await request();
        expect(store.discard).toHaveBeenCalled();
        expect(record).toBeUndefined();
    });
    it("rejects a code after the password has changed", async () => {
        await request();
        user!.passwordHash = "changed";
        await expect(
            service.confirm({
                email: "a@example.com",
                code,
                newPassword: "new-password-123",
            }),
        ).rejects.toThrow();
        expect(users.resetPassword).toHaveBeenCalledTimes(1);
    });
    it("validates reset inputs and renders purpose-specific mail", () => {
        expect(
            passwordResetConfirmSchema.safeParse({
                email: "a@example.com",
                code: "12345",
                newPassword: "short",
            }).success,
        ).toBe(false);
        const message = otpEmail("012345", "password-reset");
        expect(message.html).toContain("Đặt lại mật khẩu");
        expect(message.text).toContain("đặt lại mật khẩu");
    });
});
