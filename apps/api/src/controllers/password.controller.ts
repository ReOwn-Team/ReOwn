import {
    Body,
    Controller,
    Header,
    HttpCode,
    HttpStatus,
    Post,
    Req,
    Res,
    UnauthorizedException,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiHeader,
    ApiOperation,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { HcaptchaGuard } from "../captcha/hcaptcha.guard";
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    changePasswordSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    type ChangePasswordDto,
    type ForgotPasswordDto,
    type ResetPasswordDto,
} from "../dtos/password.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { PasswordForgotLimitGuard } from "../guards/auth-identifier-limit.guard";
import { CookieCsrfGuard } from "../guards/cookie-csrf.guard";
import type { UserProfile } from "../models/user.model";
import {
    ApiCsrfHeaders,
    ApiErrors,
    ApiRequestBody,
} from "../openapi/decorators";
import { OtpAuthService } from "../otp/otp-auth.service";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { AccessTokenProvider } from "../providers/access-token.provider";
import { PasswordService } from "../services/password.service";
import { otpRetryHeader } from "./otp.controller";

@ApiTags("auth")
@Controller({ path: "auth/password", version: "1" })
@UseGuards(CookieCsrfGuard)
export class PasswordResetController {
    constructor(private readonly otp: OtpAuthService) {}

    @Post("forgot")
    @UseGuards(HcaptchaGuard, PasswordForgotLimitGuard)
    @HttpCode(HttpStatus.ACCEPTED)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "authPasswordForgot",
        summary: "Request a password-reset code by email",
        description:
            "Always answers 202 with an OtpChallenge, whether or not the email belongs to an account (same shape and approximate timing); a code is emailed only to real active accounts. Code: 6 digits, 5 minutes, single use, 5 attempts.",
    })
    @ApiRequestBody("ForgotPasswordRequest")
    @ApiCsrfHeaders()
    @ApiHeader({
        name: "X-HCaptcha-Response",
        required: true,
        description: "Fresh hCaptcha response token.",
        schema: { type: "string" },
    })
    @ApiResponse({
        status: 202,
        schema: { $ref: "#/components/schemas/OtpChallenge" },
    })
    @ApiErrors(400, 403, 429, 500, 503)
    async forgot(
        @Body(new ZodValidationPipe(forgotPasswordSchema))
        dto: ForgotPasswordDto,
        @Res({ passthrough: true }) response: Response,
    ) {
        try {
            return await this.otp.forgotPassword(dto);
        } catch (error) {
            return otpRetryHeader(error, response);
        }
    }

    @Post("reset")
    @HttpCode(HttpStatus.NO_CONTENT)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "authPasswordReset",
        summary: "Set a new password with the emailed code",
        description:
            "Consumes the single-use code, sets the new password and revokes ALL sessions of the account; the user must log in again. A notice email is sent.",
    })
    @ApiRequestBody("ResetPasswordRequest")
    @ApiCsrfHeaders()
    @ApiResponse({ status: 204, description: "Password changed." })
    @ApiErrors(400, 401, 403, 429, 500, 503)
    async reset(
        @Body(new ZodValidationPipe(resetPasswordSchema))
        dto: ResetPasswordDto,
    ): Promise<void> {
        await this.otp.resetPassword(dto);
    }
}

@ApiTags("users")
@Controller({ path: "users/me/password", version: "1" })
export class ChangePasswordController {
    constructor(
        private readonly passwords: PasswordService,
        private readonly tokens: AccessTokenProvider,
    ) {}

    @Post()
    @UseGuards(AccessTokenGuard)
    @ApiBearerAuth("accessToken")
    @HttpCode(HttpStatus.NO_CONTENT)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "usersChangePassword",
        summary: "Change my password",
        description:
            "Requires the current password (422 CURRENT_PASSWORD_INVALID, throttled to 5 failures per 15 minutes per account). Keeps the calling session and revokes every other session. A notice email is sent.",
    })
    @ApiRequestBody("ChangePasswordRequest")
    @ApiResponse({ status: 204, description: "Password changed." })
    @ApiErrors(400, 401, 422, 429, 500, 503)
    async change(
        @CurrentUser() user: UserProfile,
        @Req() request: Request,
        @Body(new ZodValidationPipe(changePasswordSchema))
        dto: ChangePasswordDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<void> {
        // AccessTokenGuard has already verified this token; read its session family.
        const match = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "");
        if (!match) throw new UnauthorizedException();
        const { familyId } = this.tokens.verify(match[1]);
        try {
            await this.passwords.change(user.id, familyId, dto);
        } catch (error) {
            return otpRetryHeader(error, response);
        }
    }
}
