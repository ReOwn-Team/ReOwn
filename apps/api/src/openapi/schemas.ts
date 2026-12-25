import { inspectionReportSchema } from "../inspection/inspection-report";
import {
    ownerInspectionSchema,
    inspectionSchema,
    reviewSummarySchema,
    reviewDetailSchema,
    decisionResponseSchema,
    editRequestSchema,
    editResponseSchema,
} from "../inspection/inspection.schemas";
import { otpVerifySchema, otpResendSchema } from "../dtos/otp.dto";
import {
    extendZodWithOpenApi,
    OpenAPIRegistry,
    OpenApiGeneratorV3,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import type { OpenAPIObject } from "@nestjs/swagger";
import {
    loginUserSchema,
    registerUserSchema,
    updateUserSchema,
} from "../dtos/user.dto";
import type { AuthResponse, UserProfile } from "../models/user.model";
import { ACCESS_TOKEN_TTL_SECONDS } from "../providers/access-token.provider";

import { productInputSchema, productStatusSchema } from "../dtos/product.dto";
extendZodWithOpenApi(z);
const registry = new OpenAPIRegistry();

registry.register(
    "RegisterUserRequest",
    registerUserSchema.describe(
        "Name and email are trimmed before validation; email is lowercased. Phone uses E.164. Password is never trimmed.",
    ),
);
registry.register(
    "LoginUserRequest",
    loginUserSchema.describe(
        "Send exactly one identifier form: identifier (email or E.164 phone), legacy email, or phone, together with password. Email is trimmed/lowercased.",
    ),
);
registry.register(
    "UpdateUserRequest",
    updateUserSchema.describe(
        "Only displayName can be updated; it is trimmed before validation.",
    ),
);

export const userProfileSchema = registry.register(
    "UserProfile",
    z
        .object({
            id: z.string().uuid(),
            displayName: z.string(),
            avatarKey: z.string().nullable(),
            email: z.string(),
            phone: z.string(),
            emailVerified: z.number().int(),
            phoneVerified: z.number().int(),
            kycStatus: z.number().int(),
            role: z.string(),
            status: z.string(),
        })
        .strict() satisfies z.ZodType<UserProfile>,
);

export const authResponseSchema = registry.register(
    "AuthResponse",
    z
        .object({
            user: userProfileSchema,
            accessToken: z.string(),
            tokenType: z.literal("Bearer"),
            expiresIn: z.literal(ACCESS_TOKEN_TTL_SECONDS),
        })
        .strict() satisfies z.ZodType<AuthResponse>,
);

export const validationErrorSchema = registry.register(
    "ValidationError",
    z
        .object({
            message: z.literal("Validation failed"),
            errors: z.array(
                z.object({ field: z.string(), message: z.string() }).strict(),
            ),
        })
        .strict(),
);

export const httpErrorSchema = registry.register(
    "HttpError",
    z
        .object({
            statusCode: z.number().int(),
            message: z.string(),
            error: z.string().optional(),
        })
        .strict(),
);

export const healthResponseSchema = registry.register(
    "HealthResponse",
    z
        .object({
            status: z.literal("ok"),
        })
        .strict(),
);

registry.register("ProductInspectionReport", inspectionReportSchema);
registry.register("ProductInspection", inspectionSchema);
registry.register("ProductOwnerInspection", ownerInspectionSchema);
registry.register("ProductReviewSummary", reviewSummarySchema);
registry.register("ProductReviewDetail", reviewDetailSchema);
registry.register("ProductReviewDecision", decisionResponseSchema);
registry.register("ProductReviewEditRequest", editRequestSchema);
registry.register("ProductReviewEdit", editResponseSchema);
const productSummarySchema = registry.register("ProductSummary", z.object({
    id: z.string().uuid(),
    title: z.string(),
    price: z.number().int(),
    category: z.string(),
    condition: z.string(),
    location: z.string(),
    status: z.enum(["published", "hidden", "sold"]),
    reviewStatus: z.enum(["not_required", "pending", "seller_confirmation", "approved", "rejected"]),
    seller: z.object({ id: z.string().uuid(), displayName: z.string() }).strict(),
    publishedAt: z.string().nullable(),
    image: z.object({ id: z.string().uuid(), url: z.string() }).strict().nullable(),
    imageCount: z.number().int().nonnegative(),
}).strict());
registry.register("ProductSummaryPage", z.object({
    items: z.array(productSummarySchema),
    nextCursor: z.string().nullable(),
}).strict());
registry.register("ProductInput", productInputSchema);
registry.register("ProductStatusRequest", productStatusSchema);
registry.register(
    "ProductResponse",
    z.object({
        id: z.string().uuid(),
        title: z.string(),
        category: z.string(),
        description: z.string(),
        price: z.number().int(),
        condition: z.string(),
        knownDefects: z.string(),
        location: z.string(),
        fulfillmentMethods: z.array(z.enum(["shipping", "meetup"])),
        status: z.enum(["published", "hidden", "sold"]),
        reviewStatus: z.enum([
            "not_required",
            "pending",
            "seller_confirmation",
            "approved",
            "rejected",
        ]),
        revision: z.number().int(),
        purchaseVersion: z.number().int().nonnegative(),
        rejectionReason: z.string().nullable(),
        seller: z.object({ id: z.string().uuid(), displayName: z.string() }),
        publishedAt: z.string().nullable(),
        updatedAt: z.string(),
        images: z.array(
            z.object({
                id: z.string().uuid(),
                url: z.string(),
                mimeType: z.string(),
                sizeBytes: z.number().int(),
            }),
        ),
    }),
);

registry.register("OtpVerifyRequest", otpVerifySchema);
registry.register("OtpResendRequest", otpResendSchema);
registry.register(
    "OtpChallenge",
    z
        .object({
            requiresOtp: z.literal(true),
            challengeId: z.string(),
            emailHint: z.string(),
            expiresIn: z.number().int(),
            resendAfter: z.number().int(),
        })
        .strict(),
);
export type ContractSchemaName =
    | "OtpVerifyRequest"
    | "OtpResendRequest"
    | "RegisterUserRequest"
    | "LoginUserRequest"
    | "UpdateUserRequest"
    | "UserProfile"
    | "AuthResponse"
    | "ValidationError"
    | "HttpError"
    | "HealthResponse";

export function createContractSchemas() {
    const schemas =
        new OpenApiGeneratorV3(registry.definitions).generateComponents()
            .components?.schemas ?? {};
    // V3 emits scalar OAS 3.0 types; openapi3-ts also permits type arrays that Nest's types exclude.
    return schemas as NonNullable<
        NonNullable<OpenAPIObject["components"]>["schemas"]
    >;
}
