import { describe, expect, it } from "@jest/globals";
import {
    changePasswordSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
} from "../../../src/dtos/password.dto";
import {
    otpEmail,
    passwordChangedEmail,
} from "../../../src/otp/otp-email.renderer";

const id = "A".repeat(43);
describe("password DTOs", () => {
    it("normalizes the forgot email and rejects extra keys", () => {
        expect(forgotPasswordSchema.parse({ email: " Alice@Example.COM " }).email).toBe("alice@example.com");
        expect(forgotPasswordSchema.safeParse({ email: "a@b.co", x: 1 }).success).toBe(false);
    });
    it("applies the existing 12..128 password policy on reset and change", () => {
        expect(resetPasswordSchema.safeParse({ challengeId: id, code: "123456", newPassword: "short" }).success).toBe(false);
        expect(resetPasswordSchema.safeParse({ challengeId: id, code: "123456", newPassword: "x".repeat(129) }).success).toBe(false);
        expect(resetPasswordSchema.safeParse({ challengeId: id, code: "123456", newPassword: "long enough pass" }).success).toBe(true);
        expect(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "short" }).success).toBe(false);
    });
    it("rejects reusing the current password", () => {
        expect(changePasswordSchema.safeParse({ currentPassword: "same password!!", newPassword: "same password!!" }).success).toBe(false);
        expect(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "long enough pass" }).success).toBe(true);
    });
});
describe("password emails", () => {
    it("renders the reset code email in Vietnamese with no leftover placeholders", () => {
        const email = otpEmail("012345", "password_reset");
        expect(email.subject).toContain("đặt lại mật khẩu");
        for (const body of [email.html, email.text]) {
            expect(body).toContain("012345");
            expect(body).not.toMatch(/{{[^{}]+}}/);
        }
        expect(email.html).toContain("Đặt lại mật khẩu");
    });
    it("renders the change notice without any code or placeholder", () => {
        const email = passwordChangedEmail(new Date("2026-12-22T03:00:00Z"));
        for (const body of [email.html, email.text]) {
            expect(body).toContain("Mật khẩu đã được thay đổi");
            expect(body).toContain("đăng xuất");
            expect(body).not.toMatch(/{{[^{}]+}}/);
        }
        expect(email.text).not.toMatch(/\d{6}/);
        expect(email.html).toContain("cid:reown-logo");
    });
});
