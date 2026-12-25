import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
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
import { CurrentUser } from "../decorators/current-user.decorator";
import {
    cancelOrderSchema,
    createOrderSchema,
    disputeOrderSchema,
    listOrdersQuerySchema,
    resolveDisputeSchema,
} from "../dtos/order.dto";
import { AdminGuard } from "../inspection/admin.guard";
import { AccessTokenGuard } from "../guards/access-token.guard";
import { UserRateLimit, UserRateLimitGuard } from "../guards/user-rate-limit.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors, schemaRef } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { OrdersService } from "../services/orders.service";
import type { OrderAction } from "../orders/order-state";

const WRITE = { bucket: "orders-write", limit: 30, windowMs: 60_000 };
const order = (status: number) =>
    ApiResponse({ status, schema: schemaRef("OrderResponse") });

@ApiTags("orders")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, UserRateLimitGuard)
@Controller({ path: "orders", version: "1" })
export class OrdersController {
    constructor(private readonly orders: OrdersService) {}

    @Post()
    @UserRateLimit({ bucket: "orders-create", limit: 10, windowMs: 60_000 })
    @ApiOperation({
        operationId: "ordersCreate",
        summary:
            "Place an order (cash, meetup). Retrying with the same idempotencyKey returns the same order.",
    })
    @ApiBody({ schema: schemaRef("CreateOrderRequest") })
    @order(201)
    @ApiErrors(400, 401, 403, 404, 409, 422, 500)
    @Header("Cache-Control", "no-store")
    create(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(createOrderSchema))
        body: ReturnType<typeof createOrderSchema.parse>,
    ) {
        return this.orders.create(user, body);
    }

    @Get()
    @ApiOperation({
        operationId: "ordersList",
        summary: "List my purchases (role=buyer) or sales (role=seller)",
    })
    @ApiQuery({ name: "role", required: false, enum: ["buyer", "seller"] })
    @ApiQuery({ name: "status", required: false, type: String })
    @ApiQuery({ name: "limit", required: false, type: Number })
    @ApiResponse({
        status: 200,
        schema: { type: "array", items: schemaRef("OrderResponse") },
    })
    @ApiErrors(400, 401, 500)
    @Header("Cache-Control", "no-store")
    list(
        @CurrentUser() user: UserProfile,
        @Query(new ZodValidationPipe(listOrdersQuerySchema))
        query: ReturnType<typeof listOrdersQuerySchema.parse>,
    ) {
        return this.orders.list(user, query);
    }

    @Get(":id")
    @ApiOperation({
        operationId: "ordersGet",
        summary: "Get one of my orders (404 if I am not the buyer or seller)",
    })
    @order(200)
    @ApiErrors(400, 401, 404, 500)
    @Header("Cache-Control", "no-store")
    get(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
    ) {
        return this.orders.get(user, id);
    }

    @Post(":id/confirm")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @ApiOperation({ operationId: "ordersConfirm", summary: "Seller accepts a pending order" })
    @order(200)
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    confirm(@CurrentUser() user: UserProfile, @Param("id", new ParseUUIDPipe()) id: string) {
        return this.orders.act(user, id, "confirm");
    }

    @Post(":id/handover")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @ApiOperation({ operationId: "ordersHandover", summary: "Seller marks the item as handed over at the meetup" })
    @order(200)
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    handover(@CurrentUser() user: UserProfile, @Param("id", new ParseUUIDPipe()) id: string) {
        return this.orders.act(user, id, "handover");
    }

    @Post(":id/receive")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @ApiOperation({ operationId: "ordersReceive", summary: "Buyer confirms receipt and cash paid after the seller's handover; completes the order" })
    @order(200)
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    receive(@CurrentUser() user: UserProfile, @Param("id", new ParseUUIDPipe()) id: string) {
        return this.orders.act(user, id, "receive");
    }

    @Post(":id/cancel")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @ApiOperation({ operationId: "ordersCancel", summary: "Buyer or seller cancels a pending or confirmed order" })
    @ApiBody({ schema: schemaRef("CancelOrderRequest"), required: false })
    @order(200)
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    cancel(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
        @Body(new ZodValidationPipe(cancelOrderSchema.default({})))
        body: ReturnType<typeof cancelOrderSchema.parse>,
    ) {
        return this.orders.act(user, id, "cancel" as OrderAction, body.reason);
    }

    @Post(":id/dispute")
    @UserRateLimit(WRITE)
    @HttpCode(200)
    @ApiOperation({ operationId: "ordersDispute", summary: "Open a dispute on a confirmed or handed-over order; an administrator resolves it" })
    @ApiBody({ schema: schemaRef("DisputeOrderRequest") })
    @order(200)
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    dispute(
        @CurrentUser() user: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
        @Body(new ZodValidationPipe(disputeOrderSchema))
        body: ReturnType<typeof disputeOrderSchema.parse>,
    ) {
        return this.orders.act(user, id, "dispute", body.reason);
    }
}

@ApiTags("admin")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, AdminGuard)
@Controller({ path: "admin", version: "1" })
export class AdminOrderDisputesController {
    constructor(private readonly orders: OrdersService) {}

    @Post("reports/:id/resolve-dispute")
    @HttpCode(200)
    @ApiOperation({
        operationId: "adminOrderDisputeResolve",
        summary:
            "Close an order_dispute report by marking the cash order completed or cancelled (audited)",
    })
    @ApiBody({ schema: schemaRef("ResolveDisputeRequest") })
    @ApiResponse({ status: 200, schema: schemaRef("ResolveDisputeResponse") })
    @ApiErrors(400, 401, 403, 404, 409, 500)
    @Header("Cache-Control", "no-store")
    resolveDispute(
        @CurrentUser() admin: UserProfile,
        @Param("id", new ParseUUIDPipe()) id: string,
        @Body(new ZodValidationPipe(resolveDisputeSchema))
        body: ReturnType<typeof resolveDisputeSchema.parse>,
    ) {
        return this.orders.resolveDispute(admin.id, id, body);
    }
}
