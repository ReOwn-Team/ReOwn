import { UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { OtpAuthService } from "../../../src/otp/otp-auth.service";
import { MemoryOtpMail, MemoryOtpStore } from "../../helpers/otp-memory.store";

process.env.PASSWORD_RESET_MIN_MS = "0";
const known = { id: "u1", email: "alice@example.com", fingerprint: "fp-1" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mock = <T extends (...args: any[]) => any>(impl: T) => jest.fn<(...args: any[]) => any>(impl as never);
function setup() {
    const store = new MemoryOtpStore();
    const mail = new MemoryOtpMail();
    const users = {
        findResetTarget: mock(async (email: string) =>
            email === known.email ? known : null,
        ),
        resetPassword: mock(async () => known.email),
        verifyCredentials: mock(async () => ({
            user: { id: "u1", email: known.email },
            passwordHash: "h",
        })),
        completeOtpLogin: mock(async () => ({ auth: "session" })),
    };
    const service = new OtpAuthService(
        store as never,
        mail as never,
        users as never,
    );
    return { store, mail, users, service };
}
const strong = "a brand new passphrase";

describe("password reset via email OTP", () => {
    let t: ReturnType<typeof setup>;
    beforeEach(() => {
        t = setup();
    });

    it("returns an identically shaped challenge for known and unknown emails; only known gets mail", async () => {
        const a = await t.service.forgotPassword({ email: known.email });
        const b = await t.service.forgotPassword({ email: "nobody@example.com" });
        expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
        // expiresIn is floored from the remaining ms, so a slow run may see 299.
        for (const c of [a, b]) {
            expect(c).toMatchObject({ requiresOtp: true, resendAfter: 60 });
            expect(c.expiresIn).toBeGreaterThanOrEqual(299);
            expect(c.expiresIn).toBeLessThanOrEqual(300);
        }
        expect(a.challengeId).toHaveLength(43);
        expect(b.challengeId).toHaveLength(43);
        expect(a.emailHint).toBe("a***@example.com");
        expect(b.emailHint).toBe("n***@example.com");
        expect(t.mail.sent).toHaveLength(1);
        expect(t.mail.sent[0].email).toBe(known.email);
    });

    it("resets the password once, notifies by email and cannot be replayed", async () => {
        const { challengeId } = await t.service.forgotPassword({ email: known.email });
        const code = t.mail.sent[0].code;
        await t.service.resetPassword({ challengeId, code, newPassword: strong });
        expect(t.users.resetPassword).toHaveBeenCalledWith("u1", known.email, "fp-1", strong);
        await new Promise((r) => setImmediate(r));
        expect(t.mail.notices).toEqual([known.email]);
        await expect(
            t.service.resetPassword({ challengeId, code, newPassword: strong }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.users.resetPassword).toHaveBeenCalledTimes(1);
    });

    it("locks the challenge after 5 wrong codes, even for the right code afterwards", async () => {
        const { challengeId } = await t.service.forgotPassword({ email: known.email });
        const right = t.mail.sent[0].code;
        const wrong = right === "000000" ? "111111" : "000000";
        for (let i = 0; i < 5; i++)
            await expect(
                t.service.resetPassword({ challengeId, code: wrong, newPassword: strong }),
            ).rejects.toBeInstanceOf(UnauthorizedException);
        await expect(
            t.service.resetPassword({ challengeId, code: right, newPassword: strong }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.users.resetPassword).not.toHaveBeenCalled();
    });

    it("a decoy (unknown email) challenge never resets, resends without mail, and fails like a real wrong code", async () => {
        const { challengeId } = await t.service.forgotPassword({ email: "nobody@example.com" });
        await t.service.resend(challengeId);
        expect(t.mail.sent).toHaveLength(0);
        for (const code of ["000000", "123456", "999999"])
            await expect(
                t.service.resetPassword({ challengeId, code, newPassword: strong }),
            ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.users.resetPassword).not.toHaveBeenCalled();
    });

    it("keeps reset and login challenges separate in both directions", async () => {
        const reset = await t.service.forgotPassword({ email: known.email });
        const resetCode = t.mail.sent[0].code;
        await expect(
            t.service.verify({ challengeId: reset.challengeId, code: resetCode }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.users.completeOtpLogin).not.toHaveBeenCalled();
        // The failed cross-use must not have consumed the reset code.
        await t.service.resetPassword({
            challengeId: reset.challengeId,
            code: resetCode,
            newPassword: strong,
        });

        const login = await t.service.login({ identifier: known.email, password: "x" });
        const loginCode = t.mail.sent.at(-1)!.code;
        await expect(
            t.service.resetPassword({
                challengeId: login.challengeId,
                code: loginCode,
                newPassword: strong,
            }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.users.resetPassword).toHaveBeenCalledTimes(1);
    });

    it("hides delivery failures so they cannot reveal that the account exists", async () => {
        t.mail.failNext = true;
        const real = await t.service.forgotPassword({ email: known.email });
        const fake = await t.service.forgotPassword({ email: "nobody@example.com" });
        expect(Object.keys(real).sort()).toEqual(Object.keys(fake).sort());
    });

    it("does not send the notice if the reset itself is rejected", async () => {
        const { challengeId } = await t.service.forgotPassword({ email: known.email });
        t.users.resetPassword.mockRejectedValueOnce(
            new UnauthorizedException("Account credentials changed"),
        );
        await expect(
            t.service.resetPassword({
                challengeId,
                code: t.mail.sent[0].code,
                newPassword: strong,
            }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(t.mail.notices).toHaveLength(0);
    });
});
