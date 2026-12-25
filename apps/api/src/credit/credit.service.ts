import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { Prisma } from "../generated/prisma/client";
import { readPage, type ReadPageQuery } from "../dtos/read-page.dto";
import { creditOrderSelect, creditPlanSelect, creditSalesSummarySelect, ownCreditPlans, walletView } from "./credit.read-models";

export type PurchaseInput = {
    productId: string;
    expectedPrice: number;
    expectedPurchaseVersion: number;
    offerId?: string;
    idempotencyKey: string;
    installments: 3 | 6;
    fulfillment: "meetup" | "shipping";
    recipientName: string;
    recipientPhone: string;
    address?: string;
    meetupLocation?: string;
};

@Injectable()
export class CreditService {
    constructor(private readonly db: PrismaService) {}

    async wallet(userId: string) {
        const wallet = await this.db.creditWallet.findUnique({
            where: { userId },
        });
        return walletView(wallet);
    }

    async adminWallet(userId: string) {
        const user = await this.db.user.findUnique({
            where: { id: userId },
            select: {
                creditWallet: {
                    select: { creditLimit: true, outstanding: true },
                },
            },
        });
        if (!user) throw new NotFoundException("User not found");
        return walletView(user.creditWallet);
    }

    async setLimit(
        actorId: string,
        userId: string,
        creditLimit: number,
        expectedCreditLimit: number,
    ) {
        return this.db.$transaction(async (tx) => {
            const users = await tx.$queryRaw<
                Array<{ id: string }>
            >`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            if (!users.length) throw new NotFoundException("User not found");
            const existing = await tx.creditWallet.findUnique({
                where: { userId },
            });
            const outstanding = existing?.outstanding ?? 0;
            if ((existing?.creditLimit ?? 0) !== expectedCreditLimit)
                throw new ConflictException(
                    "Credit limit changed; refresh before updating",
                );

            if (creditLimit < outstanding)
                throw new ConflictException(
                    "Limit cannot be below outstanding principal",
                );
            await tx.creditWallet.upsert({
                where: { userId },
                create: { userId, creditLimit },
                update: { creditLimit },
            });
            await tx.auditLog.create({
                data: {
                    actorId,
                    actorType: "admin",
                    action: "credit_limit_set",
                    entityType: "user",
                    entityId: userId,
                    metadata: {
                        previousLimit: existing?.creditLimit ?? 0,
                        creditLimit,
                        outstanding,
                        simulated: true,
                    },
                },
            });
            return walletView({ creditLimit, outstanding });
        });
    }

    async purchaseByKey(userId: string, idempotencyKey: string) {
        const purchase = await this.db.creditPurchase.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey } },
            select: { order: { select: creditOrderSelect } },
        });
        if (!purchase) throw new NotFoundException("Purchase not found");
        return purchase.order;
    }

    async purchase(userId: string, input: PurchaseInput) {
        const fields = [
            input.productId,
            input.installments,
            input.fulfillment,
            input.recipientName,
            input.recipientPhone,
            input.address ?? null,
            input.meetupLocation ?? null,
        ];
        const digest = (value: unknown) =>
            createHash("sha256").update(JSON.stringify(value)).digest("hex");
        const hash = digest([
            ...fields,
            input.expectedPrice,
            input.expectedPurchaseVersion,
            ...(input.offerId ? [input.offerId] : []),
        ]);
        return this.db.$transaction(async (tx) => {
            // NO KEY UPDATE serializes wallet mutations while allowing seller FK key-share checks.
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            const previous = await tx.creditPurchase.findUnique({
                where: {
                    userId_idempotencyKey: {
                        userId,
                        idempotencyKey: input.idempotencyKey,
                    },
                },
                select: { requestHash: true, order: { select: creditOrderSelect } },
            });
            if (previous) {
                if (previous.requestHash !== hash)
                    throw new ConflictException(
                        "Idempotency key already used with different content",
                    );
                return previous.order;
            }

            await tx.$queryRaw`SELECT id FROM products WHERE id = ${input.productId}::uuid FOR UPDATE`;
            const product = await tx.product.findUnique({
                where: { id: input.productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.status !== "published" ||
                !["approved", "not_required"].includes(product.reviewStatus)
            )
                throw new ConflictException("Product is unavailable");
            if (product.price !== input.expectedPrice)
                throw new ConflictException("Product price changed");
            if (product.purchaseVersion !== input.expectedPurchaseVersion)
                throw new ConflictException("Product listing changed");
            if (product.sellerId === userId)
                throw new ConflictException("Cannot buy your own product");
            if (
                input.fulfillment !== "shipping" ||
                !input.address ||
                input.meetupLocation
            )
                throw new BadRequestException("New purchases require shipping");
            let purchasePrice = product.price;
            if (input.offerId) {
                const offers = await tx.$queryRaw<Array<{ amount: number }>>`
                    SELECT amount FROM marketplace_offers
                    WHERE id = ${input.offerId}::uuid AND product_id = ${product.id}::uuid
                      AND buyer_id = ${userId}::uuid AND seller_id = ${product.sellerId}::uuid
                      AND purchase_version = ${product.purchaseVersion} AND status = 'accepted'
                    FOR UPDATE`;
                if (!offers.length)
                    throw new ConflictException(
                        "Offer is unavailable or no longer valid",
                    );
                purchasePrice = offers[0].amount;
            }
            if (!product.fulfillmentMethods.includes(input.fulfillment))
                throw new BadRequestException(
                    "Fulfillment method is unavailable",
                );
            if (
                purchasePrice < input.installments ||
                purchasePrice > 1000000000 ||
                product.amount !== 1
            )
                throw new ConflictException(
                    "Product cannot be purchased with credit",
                );
            if (await tx.order.count({ where: { productId: product.id } }))
                throw new ConflictException("Product already has an order");
            const wallet = await tx.creditWallet.findUnique({
                where: { userId },
            });
            if (
                !wallet ||
                wallet.creditLimit - wallet.outstanding < purchasePrice
            )
                throw new ConflictException("Insufficient credit");
            await tx.creditWallet.update({
                where: { userId },
                data: { outstanding: { increment: purchasePrice } },
            });
            await tx.product.update({
                where: { id: product.id },
                data: { status: "sold" },
            });
            const now = new Date();
            const orderId = randomUUID();
            const base = Math.floor(purchasePrice / input.installments);
            const order = await tx.order.create({
                data: {
                    id: orderId,
                    orderCode: `SIM-${orderId.replace(/-/g, "").slice(0, 24)}`,
                    idempotencyKey: randomUUID(),
                    productId: product.id,
                    buyerId: userId,
                    sellerId: product.sellerId,
                    productSnapshot: {
                        id: product.id,
                        title: product.title,
                        price: product.price,
                        description: product.description,
                        condition: product.condition,
                    },
                    itemPrice: purchasePrice,
                    amount: 1,
                    totalPrice: purchasePrice,
                    paymentMethod: 1,
                    fulfillmentMethod: input.fulfillment === "shipping" ? 1 : 0,
                    recipientName: input.recipientName,
                    recipientPhone: input.recipientPhone,
                    ...(input.address
                        ? { deliveryAddress: { address: input.address } }
                        : {}),
                    meetupLocation: input.meetupLocation,
                    buyerNote: [],
                    status: "paid",
                    confirmedAt: now,
                    simulatedPayout: {
                        create: {
                            amount: purchasePrice,
                            status: "paid",
                            paidAt: now,
                        },
                    },
                    payments: {
                        create: {
                            idempotencyKey: randomUUID(),
                            provider: "simulated_credit",
                            amount: purchasePrice,
                            status: "paid",
                            paidAt: now,
                        },
                    },
                    installmentPlans: {
                        create: {
                            provider: "simulated_credit",
                            isSimulated: true,
                            principalAmount: purchasePrice,
                            financingFee: 0,
                            status: 1,
                            acceptedAt: now,
                            installments: {
                                create: Array.from(
                                    { length: input.installments },
                                    (_, i) => {
                                        const principal =
                                            base +
                                            (i <
                                            purchasePrice % input.installments
                                                ? 1
                                                : 0);
                                        return {
                                            sequenceNumber: i + 1,
                                            dueAt: new Date(
                                                now.getTime() +
                                                    (i + 1) * 30 * 86400000,
                                            ),
                                            principalAmount: principal,
                                            feeAmount: 0,
                                            amountDue: principal,
                                            amountPaid: 0,
                                            status: "pending",
                                        };
                                    },
                                ),
                            },
                        },
                    },
                    creditPurchase: {
                        create: {
                            userId,
                            idempotencyKey: input.idempotencyKey,
                            requestHash: hash,
                        },
                    },
                },
                select: creditOrderSelect,
            });
            if (input.offerId) {
                await tx.$executeRaw`UPDATE orders SET marketplace_offer_id = ${input.offerId}::uuid WHERE id = ${orderId}::uuid`;
            }
            return order;
        });
    }

    async overview(userId: string, query: ReadPageQuery) {
        return this.db.$transaction(async tx => {
            const wallet = await tx.creditWallet.findUnique({ where: { userId }, select: { creditLimit: true, outstanding: true } });
            return { wallet: walletView(wallet), plans: await this.plansPage(userId, query, tx) };
        }, { isolationLevel: "RepeatableRead" });
    }

    async plansPage(userId: string, query: ReadPageQuery, db: Prisma.TransactionClient = this.db) {
        let seek: Prisma.InstallmentPlanWhereInput = {};
        if (query.before) {
            const cursor = await db.installmentPlan.findFirst({ where: { ...ownCreditPlans(userId), id: query.before }, select: { id: true, acceptedAt: true } });
            if (!cursor) throw new NotFoundException("Plan cursor not found");
            seek = { OR: [{ acceptedAt: { lt: cursor.acceptedAt } }, { acceptedAt: cursor.acceptedAt, id: { lt: cursor.id } }] };
        }
        const rows = await db.installmentPlan.findMany({
            where: { ...ownCreditPlans(userId), ...seek },
            select: creditPlanSelect, orderBy: [{ acceptedAt: "desc" }, { id: "desc" }], take: query.limit + 1,
        });
        const page = readPage(rows, query.limit);
        const titles = page.items.length ? await db.$queryRaw<Array<{ id: string; title: string | null }>>(Prisma.sql`
            SELECT id, product_snapshot->>'title' AS title FROM orders
            WHERE buyer_id = ${userId}::uuid AND id IN (${Prisma.join(page.items.map(plan => Prisma.sql`${plan.order.id}::uuid`))})
        `) : [];
        const titleByOrder = new Map(titles.map(row => [row.id, row.title]));
        return { ...page, items: page.items.map(plan => ({ ...plan, order: { ...plan.order, productSnapshot: { title: titleByOrder.get(plan.order.id) ?? null } } })) };
    }

    async salesPage(userId: string, query: ReadPageQuery) {
        const where = { sellerId: userId, creditPurchase: { isNot: null } };
        let seek: Prisma.OrderWhereInput = {};
        if (query.before) {
            const cursor = await this.db.order.findFirst({ where: { ...where, id: query.before }, select: { id: true, confirmedAt: true } });
            if (!cursor) throw new NotFoundException("Sale cursor not found");
            seek = cursor.confirmedAt ? { OR: [
                { confirmedAt: { lt: cursor.confirmedAt } }, { confirmedAt: cursor.confirmedAt, id: { lt: cursor.id } }, { confirmedAt: null },
            ] } : { confirmedAt: null, id: { lt: cursor.id } };
        }
        const rows = await this.db.order.findMany({
            where: { ...where, ...seek }, select: creditSalesSummarySelect,
            orderBy: [{ confirmedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }], take: query.limit + 1,
        });
        return readPage(rows.map(({ id, orderCode, productId, buyerId, sellerId, totalPrice, status, simulatedPayout }) => ({ id, orderCode, productId, buyerId, sellerId, totalPrice, status, simulatedPayout, simulated: true as const })), query.limit);
    }

    async plans(userId: string) {
        return this.db.installmentPlan.findMany({
            where: {
                provider: "simulated_credit",
                isSimulated: true,
                order: { buyerId: userId, creditPurchase: { isNot: null } },
            },
            include: {
                order: {
                    select: {
                        id: true,
                        orderCode: true,
                        productId: true,
                        sellerId: true,
                        totalPrice: true,
                        status: true,
                        productSnapshot: true,
                    },
                },
                installments: { orderBy: { sequenceNumber: "asc" } },
            },
            orderBy: { acceptedAt: "desc" },
        });
    }

    async sales(userId: string) {
        return this.db.order.findMany({
            where: { sellerId: userId, creditPurchase: { isNot: null } },
            select: {
                id: true,
                orderCode: true,
                productId: true,
                buyerId: true,
                sellerId: true,
                totalPrice: true,
                status: true,
                fulfillmentMethod: true,
                recipientName: true,
                recipientPhone: true,
                deliveryAddress: true,
                meetupLocation: true,
                simulatedPayout: {
                    select: { amount: true, status: true, paidAt: true },
                },
            },
            orderBy: { confirmedAt: "desc" },
        });
    }

    async repay(userId: string, installmentId: string, idempotencyKey: string) {
        return this.db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            const prior = await tx.creditRepayment.findUnique({
                where: { userId_idempotencyKey: { userId, idempotencyKey } },
                include: { installment: true },
            });
            if (prior) {
                if (prior.installmentId !== installmentId)
                    throw new ConflictException(
                        "Idempotency key already used for another installment",
                    );
                return prior.installment;
            }
            const installment = await tx.installment.findFirst({
                where: {
                    id: installmentId,
                    plan: {
                        provider: "simulated_credit",
                        isSimulated: true,
                        order: {
                            buyerId: userId,
                            creditPurchase: { isNot: null },
                        },
                    },
                },
            });
            if (!installment)
                throw new NotFoundException("Installment not found");
            if (installment.status !== "pending")
                throw new ConflictException("Installment already paid");
            const earlier = await tx.installment.count({
                where: {
                    planId: installment.planId,
                    sequenceNumber: { lt: installment.sequenceNumber },
                    status: { not: "paid" },
                },
            });
            if (earlier)
                throw new ConflictException("Pay earlier installments first");
            const wallet = await tx.creditWallet.findUnique({
                where: { userId },
            });
            if (!wallet || wallet.outstanding < installment.principalAmount)
                throw new ConflictException("Wallet balance is inconsistent");
            await tx.creditWallet.update({
                where: { userId },
                data: {
                    outstanding: { decrement: installment.principalAmount },
                },
            });
            const paid = await tx.installment.update({
                where: { id: installmentId },
                data: {
                    status: "paid",
                    paidAt: new Date(),
                    amountPaid: installment.amountDue,
                },
            });
            await tx.creditRepayment.create({
                data: { userId, idempotencyKey, installmentId },
            });
            if (
                !(await tx.installment.count({
                    where: {
                        planId: installment.planId,
                        status: { not: "paid" },
                    },
                }))
            )
                await tx.installmentPlan.update({
                    where: { id: installment.planId },
                    data: { status: 2 },
                });
            return paid;
        });
    }
}
