import type {} from "multer";
import { Controller, Get, Header, Put, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../decorators/current-user.decorator";
import { AccessTokenGuard } from "../guards/access-token.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors, ApiProfileSuccess } from "../openapi/decorators";
import { AVATAR_MAX_BYTES, AvatarService } from "../services/avatar.service";

@ApiTags("users")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard)
@Controller({ path: "users/me/avatar", version: "1" })
export class AvatarController {
    constructor(private readonly avatars: AvatarService) {}

    @Put()
    @Header("Cache-Control", "no-store")
    @UseInterceptors(FileInterceptor("file", { limits: { fileSize: AVATAR_MAX_BYTES + 1, files: 1, fields: 0, parts: 1 } }))
    @ApiOperation({ operationId: "usersUpdateAvatar", summary: "Replace my avatar", description: "Upload one JPEG, PNG or WebP image, up to 5 MiB. The server decodes and normalizes it to WebP; concurrent changes may return 409." })
    @ApiConsumes("multipart/form-data")
    @ApiBody({ required: true, schema: { type: "object", required: ["file"], properties: { file: { type: "string", format: "binary" } } } })
    @ApiProfileSuccess()
    @ApiResponse({ status: 409, description: "The account or avatar changed during upload; retry.", schema: { $ref: "#/components/schemas/HttpError" } })
    @ApiErrors(400, 401, 413, 429, 500, 503)
    update(@CurrentUser() user: UserProfile, @UploadedFile() file?: Express.Multer.File) {
        return this.avatars.update(user, file);
    }

    @Get()
    @ApiOperation({ operationId: "usersGetAvatar", summary: "Read my current uploaded avatar" })
    @ApiResponse({ status: 200, content: { "image/webp": { schema: { type: "string", format: "binary" } } } })
    @ApiErrors(401, 404, 500, 503)
    async get(@CurrentUser() user: UserProfile, @Res() response: Response) {
        const bytes = await this.avatars.read(user);
        response.setHeader("Content-Type", "image/webp");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Cache-Control", "private, no-store");
        response.send(bytes);
    }
}
