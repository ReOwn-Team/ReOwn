import { z } from "zod";

export const limitSchema = z
    .object({
        creditLimit: z.number().int().min(0).max(1000000000),
        expectedCreditLimit: z.number().int().min(0).max(1000000000),
    })
    .strict();
export const purchaseSchema = z
    .object({
        productId: z.string().uuid(),
        expectedPrice: z.number().int().min(1).max(1000000000),
        expectedPurchaseVersion: z.number().int().min(0).max(2147483647),
        offerId: z.string().uuid().optional(),
        idempotencyKey: z.string().uuid(),
        installments: z.union([z.literal(3), z.literal(6)]),
        fulfillment: z.literal("shipping"),
        recipientName: z.string().trim().min(1).max(200),
        recipientPhone: z.string().trim().min(1).max(20),
        address: z.string().trim().min(1).max(500).optional(),
        meetupLocation: z.string().trim().min(1).max(500).optional(),
    })
    .strict()
    .refine(
        (v) =>
            v.fulfillment === "shipping"
                ? !!v.address && !v.meetupLocation
                : !!v.meetupLocation && !v.address,
        "Provide only the location for the chosen fulfillment method",
    );
export const repaySchema = z
    .object({ idempotencyKey: z.string().uuid() })
    .strict();
export const uuid = { type: "string" as const, format: "uuid" };
export const walletSchema = {
    type: "object" as const,
    required: [
        "creditLimit",
        "outstanding",
        "available",
        "currency",
        "simulated",
    ],
    properties: {
        creditLimit: { type: "integer" as const },
        outstanding: { type: "integer" as const },
        available: { type: "integer" as const },
        currency: { type: "string" as const, enum: ["VND"] },
        simulated: {
            type: "boolean" as const,
            enum: [true],
            description:
                "Financial settlement is mocked; wallet records are persisted.",
        },
    },
};
export const installmentSchema = {
    type: "object" as const,
    required: [
        "id",
        "planId",
        "sequenceNumber",
        "dueAt",
        "principalAmount",
        "feeAmount",
        "amountDue",
        "amountPaid",
        "status",
        "paidAt",
    ],
    properties: {
        id: uuid,
        planId: uuid,
        sequenceNumber: { type: "integer" as const },
        dueAt: { type: "string" as const, format: "date-time" },
        principalAmount: { type: "integer" as const },
        feeAmount: { type: "integer" as const },
        amountDue: { type: "integer" as const },
        amountPaid: { type: "integer" as const, nullable: true },
        status: { type: "string" as const },
        paidAt: {
            type: "string" as const,
            format: "date-time",
            nullable: true,
        },
    },
};
export const requestPurchase = {
    type: "object" as const,
    additionalProperties: false,
    required: [
        "productId",
        "expectedPrice",
        "expectedPurchaseVersion",
        "idempotencyKey",
        "installments",
        "fulfillment",
        "recipientName",
        "recipientPhone",
        "address",
    ],
    properties: {
        productId: uuid,
        expectedPrice: {
            type: "integer" as const,
            minimum: 1,
            maximum: 1000000000,
            description:
                "Previously displayed VND price; checked against the locked listing, not used as the sale price.",
        },
        offerId: {
            ...uuid,
            description:
                "Optional accepted offer owned by this buyer for this product and listing version.",
        },
        expectedPurchaseVersion: {
            type: "integer" as const,
            minimum: 0,
            maximum: 2147483647,
            description:
                "purchaseVersion from the displayed product; checked while the listing is locked.",
        },
        idempotencyKey: uuid,
        installments: { type: "integer" as const, enum: [3, 6] },
        fulfillment: { type: "string", enum: ["shipping"] },
        recipientName: {
            type: "string" as const,
            minLength: 1,
            maxLength: 200,
        },
        recipientPhone: {
            type: "string" as const,
            minLength: 1,
            maxLength: 20,
        },
        address: { type: "string" as const, minLength: 1, maxLength: 500 },
    },
    description:
        "Provide address for shipping or meetupLocation for meetup, but not both.",
};
export const repaymentBody = {
    type: "object" as const,
    additionalProperties: false,
    required: ["idempotencyKey"],
    properties: { idempotencyKey: uuid },
};
export const planSchema = {
    type: "object" as const,
    required: [
        "id",
        "orderId",
        "principalAmount",
        "financingFee",
        "status",
        "acceptedAt",
        "installments",
    ],
    properties: {
        id: uuid,
        orderId: uuid,
        principalAmount: { type: "integer" as const },
        financingFee: { type: "integer" as const },
        status: { type: "integer" as const },
        acceptedAt: { type: "string" as const, format: "date-time" },
        installments: { type: "array" as const, items: installmentSchema },
    },
};
export const orderSchema = {
    type: "object" as const,
    required: [
        "id",
        "orderCode",
        "productId",
        "buyerId",
        "sellerId",
        "totalPrice",
        "status",
        "simulated",
        "installmentPlans",
    ],
    properties: {
        id: uuid,
        orderCode: { type: "string" as const },
        productId: uuid,
        buyerId: uuid,
        sellerId: uuid,
        totalPrice: { type: "integer" as const },
        status: { type: "string" as const },
        simulated: {
            type: "boolean" as const,
            description:
                "Financial settlement is mocked; the order and plan are persisted.",
        },
        installmentPlans: { type: "array" as const, items: planSchema },
    },
};

export const creditPlanResponseSchema = {
                ...planSchema,
                required: [...planSchema.required, "order"],
                properties: {
                    ...planSchema.properties,
                    order: {
                        type: "object",
                        required: [
                            "id",
                            "orderCode",
                            "productId",
                            "sellerId",
                            "totalPrice",
                            "status",
                            "productSnapshot",
                        ],
                        properties: {
                            id: uuid,
                            orderCode: { type: "string" },
                            productId: uuid,
                            sellerId: uuid,
                            totalPrice: { type: "integer" },
                            status: { type: "string" },
                            productSnapshot: {
                                type: "object",
                                additionalProperties: true,
                            },
                        },
                    },
                },
            };
