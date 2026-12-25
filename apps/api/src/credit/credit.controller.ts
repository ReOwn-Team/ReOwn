import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
    Put,
    Query,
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
import { AccessTokenGuard } from "../guards/access-token.guard";
import { AdminGuard } from "../inspection/admin.guard";
import type { UserProfile } from "../models/user.model";
import { ApiErrors, schemaRef } from "../openapi/decorators";
import { ZodValidationPipe } from "../pipes/zod-validation.pipe";
import { CreditService, type PurchaseInput } from "./credit.service";
import {
    limitSchema, purchaseSchema, repaySchema, uuid,
    walletSchema, installmentSchema, requestPurchase, repaymentBody,
    creditPlanResponseSchema, orderSchema,
} from "./credit.schemas";
import { installmentView, planView, orderView } from "./credit.views";
import { readPageQuery, type ReadPageQuery } from "../dtos/read-page.dto";

import { ApiReadPage } from "../openapi/read-page.decorators";
const plansPageSchema = { type: "object" as const, required: ["items", "nextBefore"], properties: {
    items: { type: "array" as const, items: creditPlanResponseSchema }, nextBefore: { ...uuid, nullable: true },
} };

@ApiTags("simulated-credit")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard)
@Controller({ path: "credit", version: "1" })
export class CreditController {
    constructor(private readonly credit: CreditService) {}
    @Get("overview")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "creditOverview", summary: "Read own wallet and one bounded page of plans from a single database snapshot" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: { type: "object", required: ["wallet", "plans"], properties: { wallet: walletSchema, plans: plansPageSchema } } })
    @ApiErrors(400, 401, 404, 500)
    async overview(@CurrentUser() user: UserProfile, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        const result = await this.credit.overview(user.id, query);
        return { wallet: result.wallet, plans: { ...result.plans, items: result.plans.items.map(plan => ({ ...planView(plan), order: plan.order })) } };
    }

    @Get("plans/page")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "creditPlansPage", summary: "Read a bounded page of own repayment plans" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: plansPageSchema })
    @ApiErrors(400, 401, 404, 500)
    async plansPage(@CurrentUser() user: UserProfile, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        const page = await this.credit.plansPage(user.id, query);
        return { ...page, items: page.items.map(plan => ({ ...planView(plan), order: plan.order })) };
    }

    @Get("sales/page")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ operationId: "creditSalesPage", summary: "Read own sale summaries without recipient contact or address data" })
    @ApiReadPage()
    @ApiResponse({ status: 200, schema: { type: "object", required: ["items", "nextBefore"], properties: {
        nextBefore: { ...uuid, nullable: true }, items: { type: "array", items: { type: "object", required: ["id","orderCode","productId","buyerId","sellerId","totalPrice","status","simulated","simulatedPayout"], properties: {
            id: uuid, orderCode: { type: "string" }, productId: uuid, buyerId: uuid, sellerId: uuid, totalPrice: { type: "integer" }, status: { type: "string" }, simulated: { type: "boolean", enum: [true] },
            simulatedPayout: { type: "object", nullable: true, required: ["amount","status","paidAt"], properties: { amount: { type: "integer" }, status: { type: "string" }, paidAt: { type: "string", format: "date-time" } } },
        } } },
    } } })
    @ApiErrors(400, 401, 404, 500)
    salesPage(@CurrentUser() user: UserProfile, @Query(new ZodValidationPipe(readPageQuery)) query: ReadPageQuery) {
        return this.credit.salesPage(user.id, query);
    }

    @Get("wallet")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditWallet",
        summary: "Read own credit wallet",
        description: "The wallet is persisted; financial settlement is mocked.",
    })
    @ApiResponse({ status: 200, schema: walletSchema })
    @ApiErrors(401, 500)
    wallet(@CurrentUser() user: UserProfile) {
        return this.credit.wallet(user.id);
    }

    @Post("purchases")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditPurchase",
        summary: "Purchase a listing using credit",
        description:
            "The order and installment plan are persisted, and the real listing is marked sold; financial settlement is mocked and no funds move. The server checks expectedPrice and expectedPurchaseVersion against the locked product and returns 409 on changes. Idempotency keys are buyer-scoped; retries must use identical content including both preconditions. A successful retry returns current order and installment state. Keys from purchases made before version checking cannot be verified and return 409. Failed attempts do not reserve the key.",
    })
    @ApiBody({ schema: requestPurchase })
    @ApiResponse({ status: 200, schema: orderSchema })
    @ApiErrors(400, 401, 409, 500)
    async purchase(
        @CurrentUser() user: UserProfile,
        @Body(new ZodValidationPipe(purchaseSchema)) body: PurchaseInput,
    ) {
        return orderView(await this.credit.purchase(user.id, body));
    }

    @Get("purchases/by-key/:idempotencyKey")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditPurchaseByKey",
        summary: "Find your committed credit purchase by idempotency key",
        description:
            "Returns current order and installment state. A 404 can mean a purchase is still in flight; it does not prove the purchase failed or will not commit. Keys are scoped to the authenticated buyer. Financial settlement is mocked.",
    })
    @ApiResponse({ status: 200, schema: orderSchema })
    @ApiErrors(400, 401, 404, 500)
    async purchaseByKey(
        @CurrentUser() user: UserProfile,
        @Param("idempotencyKey", ParseUUIDPipe) key: string,
    ) {
        return orderView(await this.credit.purchaseByKey(user.id, key));
    }

    @Get("plans")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditPlans",
        summary: "List own credit installment plans",
        description: "Plans are persisted; repayment settlement is mocked.",
    })
    @ApiResponse({
        status: 200,
        schema: {
            type: "array",
            items: creditPlanResponseSchema,
        },
    })
    @ApiErrors(401, 500)
    async plans(@CurrentUser() user: UserProfile) {
        return (await this.credit.plans(user.id)).map((plan) => ({
            ...planView(plan),
            order: plan.order,
        }));
    }

    @Get("sales")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditSales",
        summary: "List own credit sales; seller payout is mocked in full",
    })
    @ApiResponse({
        status: 200,
        schema: {
            type: "array",
            items: {
                type: "object",
                required: [
                    "id",
                    "orderCode",
                    "productId",
                    "buyerId",
                    "sellerId",
                    "totalPrice",
                    "status",
                    "simulated",
                    "fulfillmentMethod",
                    "recipientName",
                    "recipientPhone",
                    "deliveryAddress",
                    "meetupLocation",
                    "simulatedPayout",
                ],
                properties: {
                    id: uuid,
                    orderCode: { type: "string" },
                    productId: uuid,
                    buyerId: uuid,
                    sellerId: uuid,
                    totalPrice: { type: "integer" },
                    status: { type: "string" },
                    simulated: {
                        type: "boolean",
                        enum: [true],
                        description:
                            "Financial settlement is mocked; the sale is persisted.",
                    },
                    fulfillmentMethod: {
                        type: "integer",
                        enum: [0, 1],
                        description: "0 = meetup, 1 = shipping",
                    },
                    recipientName: { type: "string" },
                    recipientPhone: { type: "string" },
                    deliveryAddress: {
                        type: "object",
                        nullable: true,
                        required: ["address"],
                        properties: { address: { type: "string" } },
                    },
                    meetupLocation: { type: "string", nullable: true },
                    simulatedPayout: {
                        type: "object",
                        nullable: true,
                        required: ["amount", "status", "paidAt"],
                        description:
                            "Simulated seller payout; no real transfer occurred.",
                        properties: {
                            amount: { type: "integer" },
                            status: { type: "string", enum: ["paid"] },
                            paidAt: { type: "string", format: "date-time" },
                        },
                    },
                },
            },
        },
    })
    @ApiErrors(401, 500)
    async sales(@CurrentUser() user: UserProfile) {
        return (await this.credit.sales(user.id)).map((order) => ({
            ...order,
            simulated: true,
        }));
    }

    @Post("installments/:id/pay")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "creditInstallmentPay",
        summary: "Simulate repayment of the next installment",
        description:
            "A successful same-key retry returns the current installment state, not a stored response snapshot. Keys are buyer-scoped; using one for another installment returns 409. Failed attempts do not reserve the key.",
    })
    @ApiBody({ schema: repaymentBody })
    @ApiResponse({ status: 200, schema: installmentSchema })
    @ApiErrors(400, 401, 404, 409, 500)
    async repay(
        @CurrentUser() user: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(repaySchema))
        body: { idempotencyKey: string },
    ) {
        return installmentView(
            await this.credit.repay(user.id, id, body.idempotencyKey),
        );
    }
}

@ApiTags("simulated-credit")
@ApiBearerAuth("accessToken")
@UseGuards(AccessTokenGuard, AdminGuard)
@Controller({ path: "admin/credit", version: "1" })
export class AdminCreditController {
    constructor(private readonly credit: CreditService) {}
    @Get("users/:id/limit")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "adminCreditLimitGet",
        summary: "Read a user's credit wallet",
        description: "The wallet is persisted; financial settlement is mocked.",
    })
    @ApiResponse({ status: 200, schema: walletSchema })
    @ApiResponse({
        status: 403,
        description: "Administrator role required",
        schema: schemaRef("HttpError"),
    })
    @ApiErrors(400, 401, 404, 500)
    wallet(@Param("id", ParseUUIDPipe) id: string) {
        return this.credit.adminWallet(id);
    }

    @Put("users/:id/limit")
    @Header("Cache-Control", "no-store")
    @ApiOperation({
        operationId: "adminCreditLimitSet",
        summary: "Set a user's credit limit (audited)",
        description:
            "expectedCreditLimit must match the current limit under lock or the request returns 409. After an ambiguous response, read the current wallet before deciding whether to retry. The limit cannot be reduced below outstanding principal. Financial settlement is mocked.",
    })
    @ApiBody({
        schema: {
            type: "object",
            additionalProperties: false,
            required: ["creditLimit", "expectedCreditLimit"],
            properties: {
                expectedCreditLimit: {
                    type: "integer",
                    minimum: 0,
                    maximum: 1000000000,
                },
                creditLimit: {
                    type: "integer",
                    minimum: 0,
                    maximum: 1000000000,
                },
            },
        },
    })
    @ApiResponse({ status: 200, schema: walletSchema })
    @ApiErrors(400, 401, 403, 404, 409, 500)
    setLimit(
        @CurrentUser() admin: UserProfile,
        @Param("id", ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(limitSchema))
        body: { creditLimit: number; expectedCreditLimit: number },
    ) {
        return this.credit.setLimit(
            admin.id,
            id,
            body.creditLimit,
            body.expectedCreditLimit,
        );
    }
}
