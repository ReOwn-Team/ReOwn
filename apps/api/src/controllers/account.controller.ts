import {
    Body,
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    HttpStatus,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiOperation,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../decorators/current-user.decorator";
import { deleteAccountSchema, type DeleteAccountDto } from "../dtos/password.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { AccountService } from "../services/account.service";

const LIMIT = { bucket: "account", limit: 5, windowMs: 3_600_000 };
const anyObject = { type: "object" as const, additionalProperties: true };

@ApiTags("users")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "users/me", version: "1" })
export class AccountController {
    constructor(private readonly account: AccountService) {}

    @Get("export")
    @UserRateLimit(LIMIT)
    @Header("Cache-Control", "no-store")
    @Header("Content-Disposition", 'attachment; filename="reown-data.json"')
    @ApiOperation({
        operationId: "usersExportData",
        summary: "Download all personal data held about me (Decree 13/2023)",
    })
    @ApiResponse({ status: 200, schema: anyObject })
    @ApiErrors(401, 429, 500)
    export(@CurrentUser() user: UserProfile) {
        return this.account.exportData(user.id);
    }

    @Delete()
    @UserRateLimit(LIMIT)
    @HttpCode(HttpStatus.NO_CONTENT)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "usersDeleteAccount",
        summary: "Erase my account (requires password; blocked by open orders)",
    })
    @ApiBody({ schema: anyObject })
    @ApiResponse({ status: 204, description: "Account anonymised, sessions revoked." })
    @ApiErrors(400, 401, 409, 422, 429, 500)
    async remove(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(deleteAccountSchema)) dto: DeleteAccountDto,
    ): Promise<void> {
        await this.account.deleteAccount(user.id, dto.password);
    }
}
