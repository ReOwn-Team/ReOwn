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
    changePasswordSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
} from "../dtos/password.dto";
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
import {
    cancelOrderSchema,
    createOrderSchema,
    disputeOrderSchema,
    ORDER_STATUSES,
    resolveDisputeSchema,
} from "../dtos/order.dto";
import { createReviewSchema } from "../dtos/review.dto";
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
registry.register("ProductInput", productInputSchema);
registry.register("ProductStatusRequest", productStatusSchema);
const productResponseSchema = z.object({
        id: z.string().uuid(),
        slug: z.string(),
        viewCount: z.number().int(),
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
    });
registry.register("ProductResponse", productResponseSchema);
registry.register(
    "ProductDetail",
    productResponseSchema.extend({
        seller: z.object({
            id: z.string().uuid(),
            displayName: z.string(),
            activeListings: z.number().int(),
            ratingAverage: z.number().nullable(),
            ratingCount: z.number().int(),
            memberSince: z.string(),
        }),
    }),
);
const productCardSchema = registry.register(
    "ProductCard",
    z.object({
        id: z.string().uuid(),
        slug: z.string(),
        title: z.string(),
        category: z.string(),
        price: z.number().int(),
        condition: z.string(),
        location: z.string(),
        fulfillmentMethods: z.array(z.enum(["shipping", "meetup"])),
        publishedAt: z.string().nullable(),
        seller: z.object({ id: z.string().uuid(), displayName: z.string() }),
        imageCount: z.number().int(),
        images: z.array(z.object({ id: z.string().uuid(), url: z.string() })),
    }),
);
registry.register(
    "ProductPage",
    z.object({
        items: z.array(productCardSchema),
        nextCursor: z.string().nullable(),
    }),
);
registry.register(
    "SellerProfile",
    z.object({
        id: z.string().uuid(),
        displayName: z.string(),
        verified: z.boolean(),
        memberSince: z.string(),
        soldCount: z.number().int(),
        activeListings: z.number().int(),
        ratingAverage: z.number().nullable(),
        ratingCount: z.number().int(),
        /** True once there are enough reviews for the average to mean something. */
        ratingReliable: z.boolean(),
        badges: z.array(z.enum(["kyc_verified", "top_rated"])),
        reviews: z.array(
            z.object({
                id: z.string().uuid(),
                author: z.string(),
                rating: z.number().int(),
                comment: z.string(),
                createdAt: z.string(),
            }),
        ),
    }),
);

registry.register("CreateOrderRequest", createOrderSchema);
registry.register("CancelOrderRequest", cancelOrderSchema);
registry.register("DisputeOrderRequest", disputeOrderSchema);
registry.register("CreateReviewRequest", createReviewSchema);
registry.register("ResolveDisputeRequest", resolveDisputeSchema);
registry.register(
    "ResolveDisputeResponse",
    z.object({
        reportId: z.string().uuid(),
        orderId: z.string().uuid(),
        status: z.enum(["completed", "cancelled"]),
    }),
);
registry.register(
    "OrderResponse",
    z.object({
        id: z.string().uuid(),
        orderCode: z.string(),
        status: z.enum(ORDER_STATUSES),
        role: z.enum(["buyer", "seller"]).nullable(),
        product: z.object({
            id: z.string().uuid(),
            title: z.string(),
            price: z.number().int(),
            category: z.string(),
            condition: z.string(),
            location: z.string(),
            image: z.string().nullable(),
            seller: z.object({ id: z.string().uuid(), displayName: z.string() }),
        }),
        productId: z.string().uuid(),
        /** Current public slug of the listing (null if it no longer has one). */
        productSlug: z.string().nullable(),
        buyerId: z.string().uuid(),
        sellerId: z.string().uuid(),
        itemPrice: z.number().int(),
        shippingFee: z.number().int(),
        platformFee: z.number().int(),
        amount: z.number().int(),
        totalPrice: z.number().int(),
        paymentMethod: z.literal("cash"),
        paymentStatus: z.string().nullable(),
        fulfillmentMethod: z.enum(["meetup", "shipping"]),
        recipientName: z.string(),
        recipientPhone: z.string().nullable(),
        meetupLocation: z.string().nullable(),
        buyerNote: z.array(z.string()),
        reservationExpiresAt: z.string().nullable(),
        confirmedAt: z.string().nullable(),
        cancellationReason: z.string().nullable(),
        cancelledByRole: z.enum(["buyer", "seller"]).nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
        completedAt: z.string().nullable(),
        /** Deprecated, always null: receipt requires the seller's handover. */
        buyerCanReceiveAt: z.string().nullable(),
        reviewed: z.boolean(),
        actions: z.array(
            z.enum(["confirm", "handover", "receive", "cancel", "dispute"]),
        ),
    }),
);
const reviewResponse = registry.register(
    "ReviewResponse",
    z.object({
        id: z.string().uuid(),
        orderId: z.string().uuid(),
        reviewerId: z.string().uuid(),
        revieweeId: z.string().uuid(),
        reviewerName: z.string(),
        rating: z.number().int().min(1).max(5),
        comment: z.string(),
        createdAt: z.string(),
    }),
);
registry.register(
    "UserReviewsResponse",
    z.object({
        user: z.object({ id: z.string().uuid(), displayName: z.string() }),
        reputation: z.object({
            reviewCount: z.number().int(),
            averageRating: z.number().nullable(),
            reliable: z.boolean(),
            kycVerified: z.boolean(),
            badges: z.array(z.enum(["kyc_verified", "top_rated"])),
        }),
        reviews: z.array(
            reviewResponse.omit({ orderId: true, reviewerId: true }),
        ),
    }),
);

registry.register("OtpVerifyRequest", otpVerifySchema);
registry.register("OtpResendRequest", otpResendSchema);
registry.register("ForgotPasswordRequest", forgotPasswordSchema);
registry.register("ResetPasswordRequest", resetPasswordSchema);
registry.register("ChangePasswordRequest", changePasswordSchema);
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
    | "ForgotPasswordRequest"
    | "ResetPasswordRequest"
    | "ChangePasswordRequest"
    | "RegisterUserRequest"
    | "LoginUserRequest"
    | "UpdateUserRequest"
    | "UserProfile"
    | "AuthResponse"
    | "ValidationError"
    | "HttpError"
    | "HealthResponse"
    | "OrderResponse"
    | "CreateOrderRequest"
    | "CancelOrderRequest"
    | "DisputeOrderRequest"
    | "CreateReviewRequest"
    | "ReviewResponse"
    | "UserReviewsResponse"
    | "ResolveDisputeRequest"
    | "ResolveDisputeResponse";

export function createContractSchemas() {
    const schemas =
        new OpenApiGeneratorV3(registry.definitions).generateComponents()
            .components?.schemas ?? {};
    // V3 emits scalar OAS 3.0 types; openapi3-ts also permits type arrays that Nest's types exclude.
    return schemas as NonNullable<
        NonNullable<OpenAPIObject["components"]>["schemas"]
    >;
}
