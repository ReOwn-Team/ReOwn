import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import type { UserProfile } from "../models/user.model";
import type { CreateOrderInput } from "../dtos/order.dto";
import {
    availableActions,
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

@Injectable()
export class OrdersService {
    constructor(private readonly prisma: PrismaService) {}

    private role(order: { buyerId: string; sellerId: string }, userId: string) {
        return order.buyerId === userId
            ? ("buyer" as const)
            : order.sellerId === userId
              ? ("seller" as const)
              : null;
    }

    private async createdAtByOrder(ids: string[], db: Tx | PrismaService) {
        if (!ids.length) return new Map<string, string>();
        const logs = await db.auditLog.findMany({
            where: {
                entityType: "order",
                action: "order.created",
                entityId: { in: ids },
            },
            select: { entityId: true, createdAt: true },
        });
        return new Map(logs.map((l) => [l.entityId, l.createdAt.toISOString()]));
    }

    serialize(row: OrderRow, viewerId: string, createdAt: string | null) {
        const role = this.role(row, viewerId);
        const payment = row.payments[0];
        return {
            id: row.id,
            orderCode: row.orderCode,
            status: row.status,
            role,
            product: row.productSnapshot,
            productId: row.productId,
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
            createdAt,
            reviewed: row.reviews.some((r) => r.reviewerId === viewerId),
            actions: role ? availableActions(row.status, role) : [],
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
                return this.serialize(
                    created.order,
                    user.id,
                    created.createdAt,
                );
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
        const map = await this.createdAtByOrder([existing.id], this.prisma);
        return this.serialize(existing, user.id, map.get(existing.id) ?? null);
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
        const full = await tx.order.findUniqueOrThrow({
            where: { id: order.id },
            include: orderInclude,
        });
        return { order: full, createdAt: now.toISOString() };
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
            orderBy: { id: "asc" },
            take: 500,
        });
        const dates = await this.createdAtByOrder(
            rows.map((r) => r.id),
            this.prisma,
        );
        return rows
            .map((r) => this.serialize(r, user.id, dates.get(r.id) ?? null))
            .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
            .slice(0, query.limit);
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
        const dates = await this.createdAtByOrder([row.id], this.prisma);
        return this.serialize(row, user.id, dates.get(row.id) ?? null);
    }

    async act(
        user: UserProfile,
        id: string,
        action: OrderAction,
        reason?: string,
    ) {
        const transition = ORDER_TRANSITIONS[action];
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
            if (!canTransition(action, order.status))
                throw new ConflictException({
                    statusCode: 409,
                    error: "INVALID_ORDER_STATE",
                    message: `Cannot ${action} an order that is ${order.status}`,
                });
            const now = new Date();
            const moved = await tx.order.updateMany({
                where: { id, status: { in: [...transition.from] } },
                data: {
                    status: transition.to,
                    ...(action === "confirm"
                        ? { confirmedAt: now, reservationExpiresAt: null }
                        : {}),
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
            await this.audit(tx, user.id, `order.${action}`, id, {
                from: order.status,
                to: transition.to,
                actor,
                ...(reason ? { reason } : {}),
            });
        });
        return this.get(user, id);
    }
}
