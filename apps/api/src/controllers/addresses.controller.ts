import {
    Body,
    Controller,
    Delete,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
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
import {
    createAddressSchema,
    updateAddressSchema,
    type CreateAddressInput,
    type UpdateAddressInput,
} from "../dtos/address.dto";
import { AccessTokenGuard } from "../guards/access-token.guard";
import {
    UserRateLimit,
    UserRateLimitGuard,
} from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { AddressesService } from "../services/addresses.service";

const READ = { bucket: "addresses-read", limit: 120, windowMs: 60_000 };
const WRITE = { bucket: "addresses-write", limit: 30, windowMs: 60_000 };

const addressSchema = {
    type: "object" as const,
    required: [
        "id",
        "label",
        "recipientName",
        "phone",
        "province",
        "district",
        "ward",
        "line1",
        "isDefault",
        "createdAt",
        "updatedAt",
    ],
    properties: {
        id: { type: "string" as const, format: "uuid" },
        label: { type: "string" as const, nullable: true },
        recipientName: { type: "string" as const },
        phone: { type: "string" as const },
        province: { type: "string" as const },
        district: { type: "string" as const },
        ward: { type: "string" as const },
        line1: { type: "string" as const },
        isDefault: { type: "boolean" as const },
        createdAt: { type: "string" as const },
        updatedAt: { type: "string" as const },
    },
};
const writableProperties = {
    label: { type: "string" as const, nullable: true, maxLength: 50 },
    recipientName: { type: "string" as const, maxLength: 200 },
    phone: {
        type: "string" as const,
        description: "Vietnamese number, +84 or 0 followed by 9-10 digits",
    },
    province: { type: "string" as const, maxLength: 100 },
    district: { type: "string" as const, maxLength: 100 },
    ward: { type: "string" as const, maxLength: 100 },
    line1: { type: "string" as const, minLength: 3, maxLength: 255 },
    isDefault: { type: "boolean" as const },
};

@ApiTags("addresses")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "addresses", version: "1" })
export class AddressesController {
    constructor(private readonly addresses: AddressesService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "addressesList",
        summary: "List your delivery addresses, default first",
    })
    @ApiResponse({
        status: 200,
        schema: {
            type: "object",
            required: ["items"],
            properties: { items: { type: "array", items: addressSchema } },
        },
    })
    @ApiErrors(401, 429, 500)
    list(@CurrentUser() user: UserProfile) {
        return this.addresses.list(user.id);
    }

    @Post()
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "addressesCreate",
        summary: "Add a delivery address (the first one becomes the default)",
    })
    @ApiBody({
        required: true,
        schema: {
            type: "object",
            required: [
                "recipientName",
                "phone",
                "province",
                "district",
                "ward",
                "line1",
            ],
            properties: writableProperties,
        },
    })
    @ApiResponse({ status: 201, schema: addressSchema })
    @ApiErrors(400, 401, 409, 422, 429, 500)
    create(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(createAddressSchema))
        body: CreateAddressInput,
    ) {
        return this.addresses.create(user.id, body);
    }

    @Get(":id")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(READ)
    @ApiOperation({
        operationId: "addressesGet",
        summary: "Read one of your addresses",
    })
    @ApiResponse({ status: 200, schema: addressSchema })
    @ApiErrors(400, 401, 404, 429, 500)
    get(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.addresses.get(user.id, id);
    }

    @Patch(":id")
    @Header("Cache-Control", "no-store")
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "addressesUpdate",
        summary: "Update one of your addresses",
    })
    @ApiBody({
        required: true,
        schema: { type: "object", properties: writableProperties },
    })
    @ApiResponse({ status: 200, schema: addressSchema })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    update(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(updateAddressSchema))
        body: UpdateAddressInput,
    ) {
        return this.addresses.update(user.id, id, body);
    }

    @Post(":id/default")
    @Header("Cache-Control", "no-store")
    @HttpCode(200)
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "addressesSetDefault",
        summary: "Make one of your addresses the default",
    })
    @ApiResponse({ status: 200, schema: addressSchema })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    setDefault(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.addresses.setDefault(user.id, id);
    }

    @Delete(":id")
    @HttpCode(204)
    @UserRateLimit(WRITE)
    @ApiOperation({
        operationId: "addressesDelete",
        summary: "Delete one of your addresses",
    })
    @ApiResponse({ status: 204, description: "Deleted" })
    @ApiErrors(400, 401, 404, 429, 500)
    remove(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.addresses.remove(user.id, id);
    }
}
