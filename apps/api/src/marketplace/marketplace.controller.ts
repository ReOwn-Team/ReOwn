import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    HttpException,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
    Res,
    UseGuards,
} from "@nestjs/common";
import {
    ApiBearerAuth,
    ApiBody,
    ApiOperation,
    ApiQuery,
    ApiResponse,
    ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import type { Response } from "express";
import { CurrentUser } from "../decorators/current-user.decorator";
import { AccessTokenGuard } from "../guards/access-token.guard";
import type { UserProfile } from "../models/user.model";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { ApiErrors } from "../openapi/decorators";
import { MarketplaceService } from "./marketplace.service";
import { readPageQuery, type ReadPageQuery } from "../dtos/read-page.dto";
import { ApiReadPage } from "../openapi/read-page.decorators";

const uuid = z.string().uuid();
const offer = z
    .object({
        id: uuid,
        productId: uuid,
        amount: z.number().int().min(1).max(1000000000),
    })
    .strict();
const offerQuery = z
    .object({
        before: uuid.optional(),
        productId: uuid.optional(),
        limit: z
            .string()
            .regex(/^(?:[1-9]|[1-9][0-9]|100)$/)
            .optional()
            .transform((value) => (value === undefined ? 100 : Number(value))),
        status: z.enum(["pending", "accepted", "rejected"]).optional(),
        role: z.enum(["buyer", "seller"]).optional(),
    })
    .strict();
const conversation = z.object({ productId: uuid }).strict();
const message = z
    .object({ id: uuid, body: z.string().trim().min(1).max(2000) })
    .strict();
const shipment = z
    .object({
        carrier: z.string().trim().min(1).max(100),
        trackingNumber: z.string().trim().min(1).max(150),
    })
    .strict();
const decision = z
    .object({ decision: z.enum(["accepted", "rejected"]) })
    .strict();
const idProp = { type: "string" as const, format: "uuid" };
const time = { type: "string" as const, format: "date-time" };
const nullableText = { type: "string" as const, nullable: true };
const offerView = {
    type: "object" as const,
    required: [
        "id",
        "productId",
        "buyerId",
        "sellerId",
        "amount",
        "purchaseVersion",
        "status",
        "createdAt",
    ],
    properties: {
        id: idProp,
        productId: idProp,
        buyerId: idProp,
        sellerId: idProp,
        amount: { type: "integer" as const },
        purchaseVersion: { type: "integer" as const },
        status: {
            type: "string" as const,
            enum: ["pending", "accepted", "rejected"],
        },
        createdAt: time,
    },
};
const conversationView = {
    type: "object" as const,
    required: ["id", "productId", "buyerId", "sellerId", "createdAt"],
    properties: {
        id: idProp,
        productId: idProp,
        buyerId: idProp,
        sellerId: idProp,
        createdAt: time,
    },
};
const messageView = {
    type: "object" as const,
    required: ["id", "conversationId", "senderId", "body", "createdAt"],
    properties: {
        id: idProp,
        conversationId: idProp,
        senderId: idProp,
        body: { type: "string" as const },
        createdAt: time,
    },
};
const shipmentView = {
    type: "object" as const,
    required: ["carrier", "trackingNumber", "status"],
    properties: {
        carrier: { type: "string" as const },
        trackingNumber: { type: "string" as const },
        status: { type: "string" as const, enum: ["shipped", "delivered"] },
        deliveredAt: { ...time, nullable: true },
    },
};
const orderProperties = {
    id: idProp,
    orderCode: { type: "string" as const },
    productId: idProp,
    buyerId: idProp,
    sellerId: idProp,
    productSnapshot: { type: "object" as const, additionalProperties: true },
    totalPrice: { type: "integer" as const },
    status: { type: "string" as const },
    fulfillmentMethod: { type: "integer" as const, enum: [0, 1] },
    confirmedAt: { ...time, nullable: true },
    shipmentStatus: { ...nullableText, enum: ["shipped", "delivered"] },
    simulated: { type: "boolean" as const, enum: [true] },
};
const orderView = {
    type: "object" as const,
    required: Object.keys(orderProperties),
    properties: orderProperties,
};
const orderDetail = {
    type: "object" as const,
    required: [
        ...Object.keys(orderProperties),
        "recipientName",
        "recipientPhone",
        "deliveryAddress",
        "meetupLocation",
        "offerId",
        "carrier",
        "trackingNumber",
        "shippedAt",
        "deliveredAt",
    ],
    properties: {
        ...orderProperties,
        recipientName: { type: "string" as const },
        recipientPhone: { type: "string" as const },
        deliveryAddress: {
            type: "object" as const,
            nullable: true,
            additionalProperties: true,
        },
        meetupLocation: nullableText,
        offerId: { ...idProp, nullable: true },
        carrier: nullableText,
        trackingNumber: nullableText,
        shippedAt: { ...time, nullable: true },
        deliveredAt: { ...time, nullable: true },
    },
};

@ApiTags("marketplace")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard)
@Controller({ path: "marketplace", version: "1" })
export class MarketplaceController {
    constructor(private readonly service: MarketplaceService) {}
    @Header("Cache-Control", "no-store")
    @Post("offers")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceCreateOffer",
        summary: "Submit an offer without reserving inventory",
    })
    @ApiBody({
        schema: {
            type: "object",
            required: ["id", "productId", "amount"],
            additionalProperties: false,
            properties: {
                id: idProp,
                productId: idProp,
                amount: { type: "integer", minimum: 1, maximum: 1000000000 },
            },
        },
    })
    @ApiResponse({
        status: 200,
        description: "Offer; id is the buyer-provided idempotency key",
        schema: offerView,
    })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    async offer(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(offer)) body: z.infer<typeof offer>,
        @Res({ passthrough: true }) response: Response,
    ) {
        try {
            return await this.service.offer(
                user.id,
                body.productId,
                body.amount,
                body.id,
            );
        } catch (error) {
            if (error instanceof HttpException && error.getStatus() === 429)
                response.setHeader("Retry-After", "60");
            throw error;
        }
    }
    @Header("Cache-Control", "no-store")
    @Get("offers")
    @ApiOperation({
        operationId: "marketplaceOffers",
        summary: "List own buyer and seller offers",
    })
    @ApiResponse({
        status: 200,
        description: "Up to 100 offers",
        schema: { type: "array", items: offerView },
    })
    @ApiQuery({
        name: "before",
        required: false,
        schema: { type: "string", format: "uuid" },
        description:
            "Exclusive cursor: ID of the last offer in the preceding page.",
    })
    @ApiQuery({
        name: "limit",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 100, default: 100 },
    })
    @ApiQuery({
        name: "status",
        required: false,
        enum: ["pending", "accepted", "rejected"],
    })
    @ApiQuery({ name: "role", required: false, enum: ["buyer", "seller"] })
    @ApiQuery({
        name: "productId",
        required: false,
        schema: idProp,
        description: "Only offers for this product.",
    })
    @ApiErrors(400, 401, 404, 500)
    offers(
        @CurrentUser() user: UserProfile,
        @Query(new ZodValidationPipe(offerQuery))
        query: z.infer<typeof offerQuery>,
    ) {
        return this.service.offers(user.id, query);
    }
    @Header("Cache-Control", "no-store")
    @Get("offers/:id")
    @ApiOperation({
        operationId: "marketplaceOfferById",
        summary: "Read an offer as its buyer or seller",
        description:
            "Returns the stored offer even if the listing changed or sold; checkout independently validates its current eligibility.",
    })
    @ApiResponse({
        status: 200,
        description: "Participant's offer",
        schema: offerView,
    })
    @ApiErrors(400, 401, 404, 500)
    offerById(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.service.offerById(user.id, id);
    }
    @Header("Cache-Control", "no-store")
    @Post("offers/:id/decision")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceDecideOffer",
        summary: "Seller accepts or rejects an offer",
    })
    @ApiBody({
        schema: {
            type: "object",
            required: ["decision"],
            additionalProperties: false,
            properties: {
                decision: { type: "string", enum: ["accepted", "rejected"] },
            },
        },
    })
    @ApiResponse({
        status: 200,
        description: "Decided offer",
        schema: offerView,
    })
    @ApiErrors(400, 401, 404, 409, 500)
    decide(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(decision)) body: z.infer<typeof decision>,
    ) {
        return this.service.decide(user.id, id, body.decision);
    }
    @Header("Cache-Control", "no-store")
    @Post("conversations")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceConversation",
        summary: "Start or retrieve a product conversation",
    })
    @ApiBody({
        schema: {
            type: "object",
            required: ["productId"],
            additionalProperties: false,
            properties: { productId: idProp },
        },
    })
    @ApiResponse({
        status: 200,
        description: "Conversation",
        schema: conversationView,
    })
    @ApiErrors(400, 401, 404, 500)
    conversation(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(conversation))
        body: z.infer<typeof conversation>,
    ) {
        return this.service.conversation(user.id, body.productId);
    }
    @Header("Cache-Control", "no-store")
    @Get("inbox")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "marketplaceInbox", summary: "Read a page of own conversations with public product context" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: {
        type: "object", required: ["items", "nextBefore"], properties: {
            items: { type: "array", items: { type: "object", required: [...conversationView.required, "product"], properties: { ...conversationView.properties, product: { type: "object", nullable: true, required: ["name", "image"], properties: { name: { type: "string" }, image: nullableText } } } } },
            nextBefore: { ...idProp, nullable: true },
        },
    } })
    @ApiErrors(400, 401, 404, 500)
    inbox(@CurrentUser() user: UserProfile, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        return this.service.inbox(user.id, query);
    }

    @Get("conversations/:id/messages/page")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "marketplaceMessagesPage", summary: "Read a bounded page of conversation history" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: { type: "object", required: ["items", "nextBefore"], properties: { items: { type: "array", items: messageView }, nextBefore: { ...idProp, nullable: true } } } })
    @ApiErrors(400, 401, 404, 500)
    messagesPage(@CurrentUser() user: UserProfile, @Param("id", ParseUUIDPipe) id: string, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        return this.service.messagesPage(user.id, id, query);
    }

    @Get("orders/page")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "marketplaceOrdersPage", summary: "Read a bounded page of own order summaries" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: { type: "object", required: ["items", "nextBefore"], properties: { items: { type: "array", items: orderView }, nextBefore: { ...idProp, nullable: true } } } })
    @ApiErrors(400, 401, 404, 500)
    ordersPage(@CurrentUser() user: UserProfile, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        return this.service.ordersPage(user.id, query);
    }

    @Get("conversations")
    @ApiOperation({
        operationId: "marketplaceConversations",
        summary: "List own conversations",
    })
    @ApiResponse({
        status: 200,
        description: "Up to 100 conversations",
        schema: { type: "array", items: conversationView },
    })
    @ApiErrors(401, 500)
    conversations(@CurrentUser() user: UserProfile) {
        return this.service.conversations(user.id);
    }
    @Header("Cache-Control", "no-store")
    @Get("conversations/:id/messages")
    @ApiOperation({
        operationId: "marketplaceMessages",
        summary: "List recent conversation messages",
    })
    @ApiResponse({
        status: 200,
        description: "Up to 100 messages, newest first",
        schema: { type: "array", items: messageView },
    })
    @ApiErrors(400, 401, 404, 500)
    messages(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.service.messages(user.id, id);
    }
    @Header("Cache-Control", "no-store")
    @Post("conversations/:id/messages")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceSendMessage",
        summary: "Send a screened, rate-limited message",
    })
    @ApiBody({
        schema: {
            type: "object",
            required: ["id", "body"],
            additionalProperties: false,
            properties: {
                id: idProp,
                body: { type: "string", minLength: 1, maxLength: 2000 },
            },
        },
    })
    @ApiResponse({
        status: 200,
        description: "Message; id is the sender-provided idempotency key",
        schema: messageView,
    })
    @ApiErrors(400, 401, 404, 409, 429, 500)
    async message(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(message)) body: z.infer<typeof message>,
        @Res({ passthrough: true }) response: Response,
    ) {
        try {
            return await this.service.message(user.id, id, body.id, body.body);
        } catch (error) {
            if (error instanceof HttpException && error.getStatus() === 429)
                response.setHeader("Retry-After", "60");
            throw error;
        }
    }
    @Header("Cache-Control", "no-store")
    @Get("orders")
    @ApiOperation({
        operationId: "marketplaceOrders",
        summary: "List own simulated credit orders as buyer or seller",
    })
    @ApiResponse({
        status: 200,
        description: "Up to 100 orders",
        schema: { type: "array", items: orderView },
    })
    @ApiErrors(401, 500)
    orders(@CurrentUser() user: UserProfile) {
        return this.service.orders(user.id);
    }
    @Header("Cache-Control", "no-store")
    @Get("orders/:id")
    @ApiOperation({
        operationId: "marketplaceOrder",
        summary: "Read an own credit order",
    })
    @ApiResponse({
        status: 200,
        description: "Order and shipment; settlement is simulated",
        schema: orderDetail,
    })
    @ApiErrors(400, 401, 404, 500)
    order(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.service.order(user.id, id);
    }
    @Header("Cache-Control", "no-store")
    @Post("orders/:id/shipment")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceShip",
        summary: "Seller records manual shipment",
    })
    @ApiBody({
        schema: {
            type: "object",
            required: ["carrier", "trackingNumber"],
            additionalProperties: false,
            properties: {
                carrier: { type: "string", minLength: 1, maxLength: 100 },
                trackingNumber: {
                    type: "string",
                    minLength: 1,
                    maxLength: 150,
                },
            },
        },
    })
    @ApiResponse({ status: 200, description: "Shipment", schema: shipmentView })
    @ApiErrors(400, 401, 404, 409, 500)
    ship(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(shipment)) body: z.infer<typeof shipment>,
    ) {
        return this.service.ship(
            user.id,
            id,
            body.carrier,
            body.trackingNumber,
        );
    }
    @Header("Cache-Control", "no-store")
    @Post("orders/:id/delivery")
    @HttpCode(200)
    @ApiOperation({
        operationId: "marketplaceDeliver",
        summary: "Buyer confirms delivery",
    })
    @ApiResponse({
        status: 200,
        description: "Delivered shipment",
        schema: shipmentView,
    })
    @ApiErrors(400, 401, 404, 409, 500)
    deliver(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
    ) {
        return this.service.deliver(user.id, id);
    }
}
