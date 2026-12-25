import { Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { OtpMailProvider } from "../otp/otp-mail.provider";
import { PasswordAttemptStore } from "../otp/password-attempt.store";
import { SessionEventsService } from "../redis/session-events.service";
import type { ChangePasswordDto } from "../dtos/password.dto";
import { UsersService } from "./users.service";

@Injectable()
export class PasswordService {
    private readonly logger = new Logger(PasswordService.name);
    constructor(
        private readonly users: UsersService,
        private readonly mail: OtpMailProvider,
        private readonly attempts: PasswordAttemptStore,
        private readonly events: SessionEventsService,
    ) {}

    /**
     * Authenticated change. Safer policy chosen: the caller's own session
     * family is kept (they just proved the current password) and every OTHER
     * family is revoked, so their access tokens stop working immediately.
     */
    async change(userId: string, familyId: string, dto: ChangePasswordDto) {
        await this.attempts.reserve(userId);
        let email: string;
        try {
            email = await this.users.changePassword(
                userId,
                familyId,
                dto.currentPassword,
                dto.newPassword,
            );
        } catch (error) {
            // A wrong current password keeps the slot; anything else returns it.
            if (
                (error as { getStatus?: () => number }).getStatus?.() !== 422
            )
                await this.attempts.release(userId);
            throw error;
        }
        await this.attempts.clear(userId);
        this.events.publish({ userId, keepFamilyId: familyId });
        this.mail
            .sendPasswordChanged(email, randomBytes(16).toString("hex"))
            .catch(() =>
                this.logger.warn("Password change notice was not delivered"),
            );
    }
}
