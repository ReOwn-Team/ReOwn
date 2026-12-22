import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpException,
    Injectable,
    NotFoundException,
    Optional,
} from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { ModerationService } from "./moderation.service";
import { NotificationsService } from "../notifications/notifications.service";
import type { Prisma } from "../generated/prisma/client";
import type { UserProfile } from "../models/user.model";
import type {
    CreateOrderInput,
    ResolveDisputeInput,
} from "../dtos/order.dto";
import {
    availableActions,
    buyerReceiveAvailableAt,
    canActorDo,
    canTransition,
    ORDER_TRANSITIONS,
    type OrderAction,
    type OrderActor,
} from "../orders/order-state";
import {
    ENABLED_FULFILLMENT_METHODS,
    FULFILLMENT_IN_DEVELOPMENT,
    PAYMENT_METHOD_IN_DEVELOPMENT,
    PAYMENT_PROVIDERS,
} from "../orders/payment-provider";

type Tx = Prisma.TransactionClient;
/** Statuses in which an order still holds the product. */
const HOLDING = ["pending", "confirmed", "handed_over", "disputed"];
const orderInclude = {
    payments: { select: { status: true, provider: true } },
    reviews: { select: { reviewerId: true } },
    product: { select: { slug: true } },
};
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function reservationHours(): number {
    const value = Number(process.env.ORDER_RESERVATION_HOURS);
    return Number.isFinite(value) && value > 0 ? value : 48;
}

function unavailable(code: string, message: string) {
    return new HttpException({ statusCode: 422, error: code, message }, 422);
}

function isUnique(error: unknown, target: string): boolean {
    const e = error as { code?: string; meta?: { target?: unknown } };
    return (
        e?.code === "P2002" &&
        JSON.stringify(e.meta?.target ?? "").includes(target)
    );
}

function makeOrderCode(now = new Date()): string {
    const day = now.toISOString().slice(0, 10).replaceAll("-", "");
    const suffix = randomBytes(4).toString("hex").toUpperCase();
    return `RO-${day}-${suffix}`;
}

/** Notification copy for the other party after each order action. */
const ORDER_NOTICE: Record<OrderAction, { title: string; body: string }> = {
    confirm: { title: "Người bán đã xác nhận đơn", body: "đơn hàng đã được xác nhận." },
    cancel: { title: "Đơn hàng đã bị hủy", body: "đơn hàng đã bị hủy." },
    handover: { title: "Người bán đã giao/gặp", body: "người bán đã đánh dấu đã giao hàng." },
    receive: { title: "Giao dịch hoàn tất", body: "người mua đã xác nhận nhận hàng." },
    dispute: { title: "Có tranh chấp đơn hàng", body: "đơn hàng đang có tranh chấp." },
} as Record<OrderAction, { title: string; body: string }>;

@Injectable()
export class OrdersService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly moderation: ModerationService,
        @Optional() private readonly notifications?: NotificationsService,
    ) {}

    private async tell(
        userId: string,
        order: { id: string; orderCode: string },
        title: string,
        body: string,
        status: string,
    ) {
        await this.notifications?.notify(userId, "order_update", {
            title,
            body,
            href: `/orders/${order.id}`,
            orderId: order.id,
            orderCode: order.orderCode,
            status,
        });
    }

    private role(order: { buyerId: string; sellerId: string }, userId: string) {
        return order.buyerId === userId
            ? ("buyer" as const)
            : order.sellerId === userId
              ? ("seller" as const)
              : null;
    }


    serialize(row: OrderRow, viewerId: string, now = new Date()) {
        const role = this.role(row, viewerId);
        const payment = row.payments[0];
        return {
            id: row.id,
            orderCode: row.orderCode,
            status: row.status,
            role,
            product: row.productSnapshot,
            productId: row.productId,
            productSlug: row.product?.slug ?? null,
            buyerId: row.buyerId,
            sellerId: row.sellerId,
            itemPrice: row.itemPrice,
            shippingFee: row.shippingFee ?? 0,
            platformFee: row.platformFee ?? 0,
            amount: row.amount,
            totalPrice: row.totalPrice,
            paymentMethod: row.paymentMethod,
            paymentStatus: payment?.status ?? null,
            fulfillmentMethod: row.fulfillmentMethod,
            recipientName: row.recipientName,
            // The seller only sees the buyer's phone once they have accepted the order.
            recipientPhone:
                role === "seller" && row.status === "pending"
                    ? null
                    : row.recipientPhone,
            meetupLocation: row.meetupLocation,
            buyerNote: row.buyerNote,
            reservationExpiresAt: row.reservationExpiresAt?.toISOString() ?? null,
            confirmedAt: row.confirmedAt?.toISOString() ?? null,
            cancellationReason: row.cancellationReason,
            cancelledByRole: row.cancelledById
                ? row.cancelledById === row.buyerId
                    ? "buyer"
                    : "seller"
                : null,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            completedAt: row.completedAt?.toISOString() ?? null,
            buyerCanReceiveAt:
                row.status === "confirmed" && row.confirmedAt
                    ? buyerReceiveAvailableAt(row.confirmedAt).toISOString()
                    : null,
            reviewed: row.reviews.some((r) => r.reviewerId === viewerId),
            actions: role
                ? availableActions(row.status, role, {
                      confirmedAt: row.confirmedAt,
                      now,
                  })
                : [],
        };
    }

    /** Cancel pending orders whose reservation lapsed and give the stock back. */
    private async releaseExpired(tx: Tx, productId: string, now: Date) {
        const stale = await tx.order.findMany({
            where: {
                productId,
                status: "pending",
                reservationExpiresAt: { lt: now },
            },
            select: { id: true, amount: true },
        });
        for (const order of stale) {
            const done = await tx.order.updateMany({
                where: { id: order.id, status: "pending" },
                data: {
                    status: "cancelled",
                    cancellationReason: "reservation_expired",
                },
            });
            if (done.count !== 1) continue;
            await tx.product.update({
                where: { id: productId },
                data: { amount: { increment: order.amount } },
            });
            await tx.payment.updateMany({
                where: { orderId: order.id, status: "pending" },
                data: { status: "cancelled" },
            });
            await this.audit(tx, null, "order.expired", order.id, {});
        }
    }

    private audit(
        tx: Tx,
        actorId: string | null,
        action: string,
        orderId: string,
        metadata: Prisma.InputJsonValue,
    ) {
        return tx.auditLog.create({
            data: {
                actorId,
                actorType: actorId ? "user" : "system",
                action,
                entityType: "order",
                entityId: orderId,
                metadata,
            },
        });
    }

    async create(user: UserProfile, input: CreateOrderInput) {
        const provider = PAYMENT_PROVIDERS[input.paymentMethod];
        if (!provider)
            throw unavailable(
                PAYMENT_METHOD_IN_DEVELOPMENT,
                "Phương thức thanh toán này đang phát triển. Hiện chỉ hỗ trợ tiền mặt.",
            );
        if (
            !(ENABLED_FULFILLMENT_METHODS as readonly string[]).includes(
                input.fulfillmentMethod,
            )
        )
            throw unavailable(
                FULFILLMENT_IN_DEVELOPMENT,
                "Giao hàng vận chuyển đang phát triển. Hiện chỉ hỗ trợ gặp trực tiếp.",
            );

        const replay = await this.replay(user, input);
        if (replay) return replay;

        for (let attempt = 0; ; attempt++) {
            try {
                const created = await this.prisma.$transaction((tx) =>
                    this.createInTx(tx, user, input, provider),
                );
                await this.tell(
                    created.sellerId,
                    created,
                    "Bạn có đơn hàng mới",
                    `Đơn ${created.orderCode} đang chờ bạn xác nhận.`,
                    "pending",
                );
                return this.serialize(created, user.id);
            } catch (error) {
                if (isUnique(error, "idempotency_key")) {
                    const again = await this.replay(user, input);
                    if (again) return again;
                    throw error;
                }
                if (isUnique(error, "order_code") && attempt < 3) continue;
                throw error;
            }
        }
    }

    /** Same key + same buyer + same product = same order. Anything else is a conflict. */
    private async replay(user: UserProfile, input: CreateOrderInput) {
        const existing = await this.prisma.order.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
            include: orderInclude,
        });
        if (!existing) return null;
        if (existing.buyerId !== user.id || existing.productId !== input.productId)
            throw new ConflictException("Idempotency key is already in use");
        return this.serialize(existing, user.id);
    }

    private async createInTx(
        tx: Tx,
        user: UserProfile,
        input: CreateOrderInput,
        provider: (typeof PAYMENT_PROVIDERS)[string],
    ) {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${input.productId}::uuid FOR UPDATE`;
        const product = await tx.product.findFirst({
            where: { id: input.productId, deletedAt: null },
            include: {
                category: { select: { name: true } },
                seller: { select: { id: true, displayName: true, status: true } },
                images: { orderBy: { sortOrder: "asc" }, take: 1 },
            },
        });
        if (
            !product ||
            product.status !== "published" ||
            !["approved", "not_required"].includes(product.reviewStatus)
        )
            throw new NotFoundException("Listing not found");
        if (product.sellerId === user.id)
            throw new ForbiddenException("You cannot buy your own listing");
        if (await this.moderation.isBlockedEitherWay(user.id, product.sellerId))
            throw new ForbiddenException({
                statusCode: 403,
                error: "USER_BLOCKED",
                message: "Bạn không thể đặt mua từ người dùng này.",
            });
        if (!product.fulfillmentMethods.includes(input.fulfillmentMethod))
            throw new BadRequestException(
                "Listing does not offer this fulfillment method",
            );

        const now = new Date();
        await this.releaseExpired(tx, product.id, now);
        const held = await tx.product.findUniqueOrThrow({
            where: { id: product.id },
            select: { amount: true },
        });
        const holding = await tx.order.count({
            where: { productId: product.id, status: { in: HOLDING } },
        });
        if (held.amount < 1 || holding > 0)
            throw new ConflictException({
                statusCode: 409,
                error: "PRODUCT_RESERVED",
                message: "Sản phẩm đang có người đặt hoặc đã bán.",
            });

        const quantity = 1;
        // No shipping carrier or platform fee policy has been decided: both stay 0.
        const shippingFee = 0;
        const platformFee = 0;
        const total = product.price * quantity + shippingFee + platformFee;
        const snapshot = {
            id: product.id,
            title: product.title,
            price: product.price,
            category: product.category.name,
            condition: product.condition,
            location: product.location,
            image: product.images[0]
                ? `/api/product-images/${product.images[0].id}`
                : null,
            seller: {
                id: product.seller.id,
                displayName: product.seller.displayName,
            },
        };
        const order = await tx.order.create({
            data: {
                orderCode: makeOrderCode(now),
                idempotencyKey: input.idempotencyKey,
                productId: product.id,
                buyerId: user.id,
                sellerId: product.sellerId,
                productSnapshot: snapshot,
                itemPrice: product.price,
                shippingFee,
                platformFee,
                amount: quantity,
                totalPrice: total,
                paymentMethod: "cash",
                fulfillmentMethod: input.fulfillmentMethod,
                recipientName: input.recipientName ?? user.displayName,
                recipientPhone: input.recipientPhone ?? user.phone,
                meetupLocation: input.meetupLocation ?? product.location,
                buyerNote: input.note ? [input.note] : [],
                status: "pending",
                reservationExpiresAt: new Date(
                    now.getTime() + reservationHours() * 3_600_000,
                ),
            },
        });
        const init = provider.initiate({ orderId: order.id, amount: total });
        await tx.payment.create({
            data: {
                orderId: order.id,
                idempotencyKey: randomUUID(),
                provider: provider.name,
                providerPaymentId: init.providerPaymentId,
                amount: total,
                status: init.status,
                expiresAt: init.expiresAt,
            },
        });
        await tx.product.update({
            where: { id: product.id },
            data: { amount: { decrement: quantity } },
        });
        await this.audit(tx, user.id, "order.created", order.id, {
            productId: product.id,
        });
        return tx.order.findUniqueOrThrow({
            where: { id: order.id },
            include: orderInclude,
        });
    }

    async list(
        user: UserProfile,
        query: { role: OrderActor; status?: string; limit: number },
    ) {
        const rows = await this.prisma.order.findMany({
            where: {
                ...(query.role === "buyer"
                    ? { buyerId: user.id }
                    : { sellerId: user.id }),
                ...(query.status ? { status: query.status } : {}),
            },
            include: orderInclude,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: query.limit,
        });
        return rows.map((r) => this.serialize(r, user.id));
    }

    /** 404 (never 403) for orders the caller is not part of, so ids cannot be probed. */
    async get(user: UserProfile, id: string) {
        const row = await this.prisma.order.findFirst({
            where: {
                id,
                OR: [{ buyerId: user.id }, { sellerId: user.id }],
            },
            include: orderInclude,
        });
        if (!row) throw new NotFoundException("Order not found");
        return this.serialize(row, user.id);
    }

    async act(
        user: UserProfile,
        id: string,
        action: OrderAction,
        reason?: string,
    ) {
        const transition = ORDER_TRANSITIONS[action];
        let changed: { id: string; orderCode: string; otherId: string } | null =
            null;
        await this.prisma.$transaction(async (tx) => {
            const order = await tx.order.findFirst({
                where: {
                    id,
                    OR: [{ buyerId: user.id }, { sellerId: user.id }],
                },
            });
            if (!order) throw new NotFoundException("Order not found");
            const actor = this.role(order, user.id)!;
            if (!canActorDo(action, actor))
                throw new ForbiddenException(
                    "You are not allowed to perform this action",
                );
            const now = new Date();
            if (
                !canTransition(action, order.status, {
                    confirmedAt: order.confirmedAt,
                    now,
                })
            ) {
                if (action === "receive" && order.status === "confirmed")
                    throw new ConflictException({
                        statusCode: 409,
                        error: "RECEIVE_NOT_YET_ALLOWED",
                        message:
                            "Người bán cần bấm đã giao/gặp trước. Bạn có thể tự xác nhận đã nhận sau thời gian chờ.",
                        availableAt: order.confirmedAt
                            ? buyerReceiveAvailableAt(order.confirmedAt).toISOString()
                            : null,
                    });
                throw new ConflictException({
                    statusCode: 409,
                    error: "INVALID_ORDER_STATE",
                    message: `Cannot ${action} an order that is ${order.status}`,
                });
            }
            const moved = await tx.order.updateMany({
                where: { id, status: order.status },
                data: {
                    status: transition.to,
                    ...(action === "confirm"
                        ? { confirmedAt: now, reservationExpiresAt: null }
                        : {}),
                    ...(action === "receive" ? { completedAt: now } : {}),
                    ...(action === "cancel"
                        ? {
                              cancelledById: user.id,
                              cancellationReason: reason ?? null,
                          }
                        : {}),
                },
            });
            // A concurrent request already moved the order.
            if (moved.count !== 1)
                throw new ConflictException({
                    statusCode: 409,
                    error: "INVALID_ORDER_STATE",
                    message: "Order state changed, reload and retry",
                });
            if (action === "cancel") {
                await tx.$queryRaw`SELECT id FROM products WHERE id = ${order.productId}::uuid FOR UPDATE`;
                await tx.product.update({
                    where: { id: order.productId },
                    data: { amount: { increment: order.amount } },
                });
                await tx.payment.updateMany({
                    where: { orderId: id, status: "pending" },
                    data: { status: "cancelled" },
                });
            }
            if (action === "receive") {
                await tx.payment.updateMany({
                    where: { orderId: id, status: "pending" },
                    data: { status: "paid", paidAt: now },
                });
                await tx.product.update({
                    where: { id: order.productId },
                    data: { status: "sold" },
                });
            }
            if (action === "dispute") {
                await tx.report.create({
                    data: {
                        reporterId: user.id,
                        orderId: id,
                        productId: order.productId,
                        reportedUserId:
                            actor === "buyer" ? order.sellerId : order.buyerId,
                        reasonCode: "order_dispute",
                        description: reason ?? "",
                        status: "open",
                    },
                });
            }
            changed = {
                id,
                orderCode: order.orderCode,
                otherId: actor === "buyer" ? order.sellerId : order.buyerId,
            };
            await this.audit(tx, user.id, `order.${action}`, id, {
                from: order.status,
                to: transition.to,
                actor,
                ...(action === "receive" && order.status === "confirmed"
                    ? { withoutHandover: true }
                    : {}),
                ...(reason ? { reason } : {}),
            });
        });
        if (changed) {
            const done = changed as { id: string; orderCode: string; otherId: string };
            const copy = ORDER_NOTICE[action];
            await this.tell(
                done.otherId,
                done,
                copy.title,
                `Đơn ${done.orderCode}: ${copy.body}`,
                transition.to,
            );
        }
        return this.get(user, id);
    }

    /**
     * Admin closes an `order_dispute` report by recording what happened to the
     * cash deal: completed (item and cash changed hands) or cancelled (the
     * listing becomes available again). No money moves on ReOwn either way.
     */
    async resolveDispute(
        adminId: string,
        reportId: string,
        input: ResolveDisputeInput,
    ) {
        const outcome = await this.prisma.$transaction(async (tx) => {
            const report = await tx.report.findUnique({
                where: { id: reportId },
                select: { id: true, reasonCode: true, orderId: true, status: true },
            });
            if (!report) throw new NotFoundException("Report not found");
            if (report.reasonCode !== "order_dispute" || !report.orderId)
                throw new BadRequestException({
                    statusCode: 400,
                    error: "NOT_ORDER_DISPUTE",
                    message: "Báo cáo này không phải tranh chấp đơn hàng.",
                });
            if (!["open", "in_review"].includes(report.status))
                throw new ConflictException({
                    statusCode: 409,
                    error: "REPORT_CLOSED",
                    message: "Báo cáo đã được xử lý.",
                });
            const orderId = report.orderId;
            await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
            const order = await tx.order.findUniqueOrThrow({
                where: { id: orderId },
            });
            if (order.status !== "disputed")
                throw new ConflictException({
                    statusCode: 409,
                    error: "INVALID_ORDER_STATE",
                    message: `Order is ${order.status}, not disputed`,
                });
            const now = new Date();
            const completed = input.outcome === "completed";
            await tx.order.update({
                where: { id: orderId },
                data: completed
                    ? { status: "completed", completedAt: now }
                    : {
                          status: "cancelled",
                          cancellationReason: `admin: ${input.note}`,
                      },
            });
            if (completed) {
                await tx.payment.updateMany({
                    where: { orderId, status: "pending" },
                    data: { status: "paid", paidAt: now },
                });
                await tx.product.update({
                    where: { id: order.productId },
                    data: { status: "sold" },
                });
            } else {
                await tx.$queryRaw`SELECT id FROM products WHERE id = ${order.productId}::uuid FOR UPDATE`;
                await tx.product.update({
                    where: { id: order.productId },
                    data: { amount: { increment: order.amount } },
                });
                await tx.payment.updateMany({
                    where: { orderId, status: "pending" },
                    data: { status: "cancelled" },
                });
            }
            // Every open dispute report on this order is closed by the decision.
            await tx.report.updateMany({
                where: {
                    orderId,
                    reasonCode: "order_dispute",
                    status: { in: ["open", "in_review"] },
                },
                data: {
                    status: "resolved",
                    resolutionNote: input.note,
                    resolvedAt: now,
                    assignedToId: adminId,
                    updatedAt: now,
                },
            });
            await tx.auditLog.create({
                data: {
                    actorId: adminId,
                    actorType: "admin",
                    action: "admin.order.dispute_resolve",
                    entityType: "order",
                    entityId: orderId,
                    metadata: {
                        reportId,
                        from: "disputed",
                        to: input.outcome,
                        note: input.note,
                    },
                },
            });
            return {
                reportId,
                orderId,
                status: input.outcome,
                parties: [order.buyerId, order.sellerId],
                orderCode: order.orderCode,
            };
        });
        const { parties, orderCode, ...result } = outcome;
        for (const userId of parties)
            await this.tell(
                userId,
                { id: result.orderId, orderCode },
                "Tranh chấp đã được xử lý",
                `Đơn ${orderCode} được ghi nhận là ${
                    input.outcome === "completed" ? "hoàn tất" : "đã hủy"
                }.`,
                input.outcome,
            );
        return result;
    }
}
