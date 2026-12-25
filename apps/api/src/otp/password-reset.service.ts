import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { ACTIVE_USER_STATUS } from "../models/user.model";
import { PrismaService } from "../prisma/prisma.service";
import { UsersService } from "../services/users.service";
import { OtpMailProvider } from "./otp-mail.provider";
import { PasswordResetStore } from "./password-reset.store";

const email = z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());
export const passwordResetRequestSchema = z.object({ email }).strict();
export const passwordResetConfirmSchema = z
    .object({
        email,
        code: z.string().regex(/^\d{6}$/),
        newPassword: z.string().min(12).max(128),
    })
    .strict();
export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;
export type PasswordResetConfirm = z.infer<typeof passwordResetConfirmSchema>;

@Injectable()
export class PasswordResetService {
    constructor(
        private readonly store: PasswordResetStore,
        private readonly mail: OtpMailProvider,
        private readonly prisma: PrismaService,
        private readonly users: UsersService,
    ) {}
    private mac(context: string, value: string) {
        const secret = process.env.OTP_SECRET ?? process.env.JWT_SECRET;
        if (!secret || secret.length < 32)
            throw new ServiceUnavailableException(
                "OTP secret is not configured",
            );
        return createHmac("sha256", secret)
            .update(`reown-password-reset:${context}:`)
            .update(value)
            .digest("hex");
    }
    async request(input: PasswordResetRequest): Promise<void> {
        const { email } = passwordResetRequestSchema.parse(input);
        const startedAt = Date.now();
        this.mail.assertConfigured();
        const key = this.mac("recipient", email);
        const user = await this.prisma.user.findUnique({
            where: { email },
            select: { id: true, status: true, passwordHash: true },
        });
        const eligible = user?.status === ACTIVE_USER_STATUS ? user : null;
        const code = String(randomInt(1000000)).padStart(6, "0");
        const version = randomBytes(16).toString("hex");
        await this.store.reserve(key, {
            version,
            digest: this.mac("code", `${key}:${code}`),
            userId: eligible?.id ?? null,
            fingerprint: eligible
                ? createHash("sha256")
                      .update(eligible.passwordHash)
                      .digest("hex")
                : null,
            ready: false,
        });
        try {
            if (eligible) {
                try {
                    await this.mail.send(
                        email,
                        code,
                        "password-reset",
                        version,
                    );
                    await this.store.activate(key, version);
                } catch {
                    // Delivery failures must not reveal whether an account exists.
                    await this.store.discard(key, version);
                }
            }
        } finally {
            // Cover the mail provider's eight-second timeout for unknown accounts too.
            const remaining = 8500 - (Date.now() - startedAt);
            if (remaining > 0)
                await new Promise((resolve) => setTimeout(resolve, remaining));
        }
    }
    async confirm(input: PasswordResetConfirm): Promise<void> {
        const { email, code, newPassword } =
            passwordResetConfirmSchema.parse(input);
        const key = this.mac("recipient", email);
        const record = await this.store.consume(
            key,
            this.mac("code", `${key}:${code}`),
        );
        await this.users.resetPassword(
            record.userId!,
            email,
            newPassword,
            record.fingerprint!,
        );
    }
}
