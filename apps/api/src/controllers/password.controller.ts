import {
    Body,
    Controller,
    Header,
    HttpCode,
    Post,
    Res,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiNoContentResponse,
    ApiOperation,
    ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    changePasswordSchema,
    type ChangePasswordDto,
} from "../dtos/password.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { CookieCsrfGuard } from "../guards/cookie-csrf.guard";
import type { UserProfile } from "../models/user.model";
import { ApiCsrfHeaders, ApiErrors } from "../openapi/decorators";
import {
    PasswordResetService,
    passwordResetConfirmSchema,
    passwordResetRequestSchema,
    type PasswordResetConfirm,
    type PasswordResetRequest,
} from "../otp/password-reset.service";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { AuthCookieProvider } from "../providers/auth-cookie.provider";
import { UsersService } from "../services/users.service";
import { otpRetryHeader } from "./otp.controller";

@ApiTags("auth")
@Controller({ path: "auth/password", version: "1" })
@UseGuards(CookieCsrfGuard)
export class PasswordController {
    constructor(
        private readonly reset: PasswordResetService,
        private readonly users: UsersService,
        private readonly cookies: AuthCookieProvider,
    ) {}

    @Post("reset/request")
    @HttpCode(204)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "passwordResetRequest",
        summary: "Request a password reset code",
    })
    @ApiCsrfHeaders()
    @ApiBody({
        schema: {
            type: "object",
            additionalProperties: false,
            required: ["email"],
            properties: {
                email: { type: "string", format: "email", maxLength: 254 },
            },
        },
    })
    @ApiNoContentResponse({
        description: "Request accepted without disclosing account existence.",
    })
    @ApiErrors(400, 403, 429, 500, 503)
    async requestReset(
        @Body(new ZodValidationPipe(passwordResetRequestSchema))
        dto: PasswordResetRequest,
        @Res({ passthrough: true }) response: Response,
    ): Promise<void> {
        try {
            await this.reset.request(dto);
        } catch (error) {
            otpRetryHeader(error, response);
        }
    }

    @Post("reset/confirm")
    @HttpCode(204)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "passwordResetConfirm",
        summary: "Confirm a password reset",
    })
    @ApiCsrfHeaders()
    @ApiBody({
        schema: {
            type: "object",
            additionalProperties: false,
            required: ["email", "code", "newPassword"],
            properties: {
                email: { type: "string", format: "email", maxLength: 254 },
                code: { type: "string", pattern: "^[0-9]{6}$" },
                newPassword: { type: "string", minLength: 12, maxLength: 128 },
            },
        },
    })
    @ApiNoContentResponse({
        description: "Password reset and refresh cookie cleared.",
    })
    @ApiErrors(400, 401, 403, 429, 500, 503)
    async confirmReset(
        @Body(new ZodValidationPipe(passwordResetConfirmSchema))
        dto: PasswordResetConfirm,
        @Res({ passthrough: true }) response: Response,
    ): Promise<void> {
        await this.reset.confirm(dto);
        this.cookies.clear(response);
    }

    @Post("change")
    @HttpCode(204)
    @Header("Cache-Control", "no-store")
    @UseGuards(AccessTokenGuard)
    @ApiBearerAuth("accessToken")
    @ApiOperation({
        operationId: "passwordChange",
        summary: "Change the current user's password",
    })
    @ApiCsrfHeaders()
    @ApiBody({
        schema: {
            type: "object",
            additionalProperties: false,
            required: ["currentPassword", "newPassword"],
            properties: {
                currentPassword: {
                    type: "string",
                    minLength: 1,
                    maxLength: 128,
                },
                newPassword: { type: "string", minLength: 12, maxLength: 128 },
            },
        },
    })
    @ApiNoContentResponse({
        description: "Password changed and refresh cookie cleared.",
    })
    @ApiErrors(400, 401, 403, 429, 500, 503)
    async change(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(changePasswordSchema))
        dto: ChangePasswordDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<void> {
        await this.users.changePassword(
            user.id,
            dto.currentPassword,
            dto.newPassword,
        );
        this.cookies.clear(response);
    }
}
