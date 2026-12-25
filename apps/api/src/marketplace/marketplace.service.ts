import {
    BadRequestException,
    ConflictException,
    HttpException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { validateMessage } from "./message-screen";
import type { InboxRow, MessageRow, OrderSummaryRow } from "./read.models";
import { readPage, type ReadPageQuery } from "../dtos/read-page.dto";

@Injectable()
export class MarketplaceService {
    constructor(private readonly db: PrismaService) {}

    async offer(userId: string, productId: string, amount: number, id: string) {
        return this.db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            const existing = await tx.$queryRaw<
                any[]
            >`SELECT id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", amount, purchase_version AS "purchaseVersion", status, created_at AS "createdAt" FROM marketplace_offers WHERE id = ${id}::uuid`;
            if (existing.length) {
                if (
                    existing[0].buyerId !== userId ||
                    existing[0].productId !== productId ||
                    existing[0].amount !== amount
                )
                    throw new ConflictException("Offer key already used");
                return existing[0];
            }
            const [{ recent }] = await tx.$queryRaw<
                Array<{ recent: bigint }>
            >`SELECT count(*) AS recent FROM marketplace_offers WHERE buyer_id = ${userId}::uuid AND created_at > clock_timestamp() - INTERVAL '1 minute'`;
            if (recent >= 10n)
                throw new HttpException("Offer rate limit exceeded", 429);
            const [{ pending }] = await tx.$queryRaw<
                Array<{ pending: bigint }>
            >`SELECT count(*) AS pending FROM marketplace_offers o JOIN products p ON p.id = o.product_id WHERE o.buyer_id = ${userId}::uuid AND o.status = 'pending' AND p.deleted_at IS NULL AND p.status = 'published' AND p.review_status IN ('approved', 'not_required') AND p.purchase_version = o.purchase_version`;
            if (pending >= 20n)
                throw new ConflictException("Too many pending offers");
            await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
            const product = await tx.product.findUnique({
                where: { id: productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.status !== "published" ||
                !["approved", "not_required"].includes(product.reviewStatus)
            )
                throw new NotFoundException("Product not found");
            if (product.sellerId === userId)
                throw new BadRequestException(
                    "Cannot offer on your own product",
                );
            const rows = await tx.$queryRaw<
                any[]
            >`INSERT INTO marketplace_offers (id, product_id, buyer_id, seller_id, amount, purchase_version, status, created_at) VALUES (${id}::uuid, ${productId}::uuid, ${userId}::uuid, ${product.sellerId}::uuid, ${amount}, ${product.purchaseVersion}, 'pending', clock_timestamp()) ON CONFLICT (id) DO NOTHING RETURNING id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", amount, purchase_version AS "purchaseVersion", status, created_at AS "createdAt"`;
            if (!rows.length)
                throw new ConflictException("Offer key already used");
            return rows[0];
        });
    }

    async offers(
        userId: string,
        options: {
            before?: string;
            limit: number;
            status?: string;
            role?: string;
            productId?: string;
        },
    ) {
        const before = options.before ?? null;
        if (before) {
            const cursor = await this.db.$queryRaw<
                Array<{ id: string }>
            >`SELECT id FROM marketplace_offers WHERE id = ${before}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
            if (!cursor.length)
                throw new NotFoundException("Offer cursor not found");
        }
        const status = options.status ?? null;
        const role = options.role ?? null;
        const productId = options.productId ?? null;
        return this.db
            .$queryRaw`SELECT id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", amount, purchase_version AS "purchaseVersion", status, created_at AS "createdAt" FROM marketplace_offers WHERE (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid) AND (${productId}::uuid IS NULL OR product_id = ${productId}::uuid) AND (${status}::text IS NULL OR status = ${status}) AND (${role}::text IS NULL OR (${role} = 'buyer' AND buyer_id = ${userId}::uuid) OR (${role} = 'seller' AND seller_id = ${userId}::uuid)) AND (${before}::uuid IS NULL OR (created_at, id) < (SELECT created_at, id FROM marketplace_offers WHERE id = ${before}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid))) ORDER BY created_at DESC, id DESC LIMIT ${options.limit}`;
    }

    async offerById(userId: string, id: string) {
        const rows = await this.db.$queryRaw<
            Array<{
                id: string;
                productId: string;
                buyerId: string;
                sellerId: string;
                amount: number;
                purchaseVersion: number;
                status: string;
                createdAt: Date;
            }>
        >`SELECT id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", amount, purchase_version AS "purchaseVersion", status, created_at AS "createdAt" FROM marketplace_offers WHERE id = ${id}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
        if (!rows.length) throw new NotFoundException("Offer not found");
        return rows[0];
    }

    async decide(
        userId: string,
        id: string,
        decision: "accepted" | "rejected",
    ) {
        return this.db.$transaction(async (tx) => {
            const rows = await tx.$queryRaw<
                any[]
            >`SELECT id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", amount, purchase_version AS "purchaseVersion", status, created_at AS "createdAt" FROM marketplace_offers WHERE id = ${id}::uuid AND seller_id = ${userId}::uuid FOR UPDATE`;
            const offer = rows[0];
            if (!offer) throw new NotFoundException("Offer not found");
            if (offer.status === decision) return offer;
            if (offer.status !== "pending")
                throw new ConflictException("Offer already decided");
            // Avoid product locks here: checkout locks product before offer. Version is rechecked at checkout.
            const product = await tx.product.findUnique({
                where: { id: offer.productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.status !== "published" ||
                !["approved", "not_required"].includes(product.reviewStatus) ||
                product.purchaseVersion !== offer.purchaseVersion
            )
                throw new ConflictException(
                    "Listing changed or is unavailable",
                );
            await tx.$executeRaw`UPDATE marketplace_offers SET status = ${decision} WHERE id = ${id}::uuid`;
            return { ...offer, status: decision };
        });
    }

    async conversation(userId: string, productId: string) {
        const product = await this.db.product.findUnique({
            where: { id: productId },
        });
        if (
            !product ||
            product.deletedAt ||
            product.status !== "published" ||
            !["approved", "not_required"].includes(product.reviewStatus)
        )
            throw new NotFoundException("Product not found");
        if (product.sellerId === userId)
            throw new BadRequestException(
                "Cannot start a conversation with yourself",
            );
        const id = randomUUID();
        const rows = await this.db.$queryRaw<
            any[]
        >`INSERT INTO marketplace_conversations (id, product_id, buyer_id, seller_id) VALUES (${id}::uuid, ${productId}::uuid, ${userId}::uuid, ${product.sellerId}::uuid) ON CONFLICT (product_id, buyer_id) DO UPDATE SET product_id = EXCLUDED.product_id RETURNING id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", created_at AS "createdAt"`;
        return rows[0];
    }
    async inbox(userId: string, query: ReadPageQuery) {
        const before = query.before ?? null;
        if (before) {
            const cursor = await this.db.$queryRaw<Array<{ id: string }>>`SELECT id FROM marketplace_conversations WHERE id = ${before}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
            if (!cursor.length) throw new NotFoundException("Conversation cursor not found");
        }
        const rows = await this.db.$queryRaw<InboxRow[]>`
            SELECT c.id, c.product_id AS "productId", c.buyer_id AS "buyerId", c.seller_id AS "sellerId", c.created_at AS "createdAt",
              CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('name',p.title,'image',CASE WHEN photo.id IS NULL THEN NULL ELSE '/api/product-images/' || photo.id::text END) ELSE NULL END AS product
            FROM marketplace_conversations c
            LEFT JOIN products p ON p.id = c.product_id AND p.deleted_at IS NULL AND p.status = 'published' AND p.review_status IN ('approved','not_required')
            LEFT JOIN LATERAL (SELECT id FROM product_images WHERE product_id = p.id ORDER BY sort_order ASC, id ASC LIMIT 1) photo ON true
            WHERE (c.buyer_id = ${userId}::uuid OR c.seller_id = ${userId}::uuid)
              AND (${before}::uuid IS NULL OR (c.created_at,c.id) < (SELECT created_at,id FROM marketplace_conversations WHERE id = ${before}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)))
            ORDER BY c.created_at DESC,c.id DESC LIMIT ${query.limit + 1}`;
        return readPage(rows, query.limit);
    }
    async messagesPage(userId: string, id: string, query: ReadPageQuery) {
        const allowed = await this.db.$queryRaw<Array<{ id: string }>>`SELECT id FROM marketplace_conversations WHERE id = ${id}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
        if (!allowed.length) throw new NotFoundException("Conversation not found");
        const before = query.before ?? null;
        if (before) {
            const cursor = await this.db.$queryRaw<Array<{ id: string }>>`SELECT id FROM marketplace_messages WHERE id = ${before}::uuid AND conversation_id = ${id}::uuid`;
            if (!cursor.length) throw new NotFoundException("Message cursor not found");
        }
        const rows = await this.db.$queryRaw<MessageRow[]>`SELECT id, conversation_id AS "conversationId", sender_id AS "senderId", body, created_at AS "createdAt" FROM marketplace_messages WHERE conversation_id = ${id}::uuid AND (${before}::uuid IS NULL OR (created_at,id) < (SELECT created_at,id FROM marketplace_messages WHERE id = ${before}::uuid AND conversation_id = ${id}::uuid)) ORDER BY created_at DESC,id DESC LIMIT ${query.limit + 1}`;
        return readPage(rows, query.limit);
    }
    async ordersPage(userId: string, query: ReadPageQuery) {
        const before = query.before ?? null;
        if (before) {
            const cursor = await this.db.$queryRaw<Array<{ id: string }>>`SELECT o.id FROM orders o JOIN credit_purchases cp ON cp.order_id=o.id WHERE o.id=${before}::uuid AND (o.buyer_id=${userId}::uuid OR o.seller_id=${userId}::uuid)`;
            if (!cursor.length) throw new NotFoundException("Order cursor not found");
        }
        const rows = await this.db.$queryRaw<OrderSummaryRow[]>`
            SELECT o.id,o.order_code AS "orderCode",o.product_id AS "productId",o.buyer_id AS "buyerId",o.seller_id AS "sellerId",jsonb_build_object('title',o.product_snapshot->>'title') AS "productSnapshot",o.total_price AS "totalPrice",o.status,o.fulfillment_method AS "fulfillmentMethod",o.confirmed_at AS "confirmedAt",s.status AS "shipmentStatus",true AS simulated
            FROM orders o JOIN credit_purchases cp ON cp.order_id=o.id LEFT JOIN marketplace_shipments s ON s.order_id=o.id
            WHERE (o.buyer_id=${userId}::uuid OR o.seller_id=${userId}::uuid)
              AND (${before}::uuid IS NULL OR (COALESCE(o.confirmed_at,'-infinity'::timestamp),o.id) < (SELECT COALESCE(confirmed_at,'-infinity'::timestamp),id FROM orders WHERE id=${before}::uuid AND (buyer_id=${userId}::uuid OR seller_id=${userId}::uuid)))
            ORDER BY COALESCE(o.confirmed_at,'-infinity'::timestamp) DESC,o.id DESC LIMIT ${query.limit + 1}`;
        return readPage(rows, query.limit);
    }
    async conversations(userId: string) {
        return this.db
            .$queryRaw`SELECT id, product_id AS "productId", buyer_id AS "buyerId", seller_id AS "sellerId", created_at AS "createdAt" FROM marketplace_conversations WHERE buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid ORDER BY created_at DESC, id DESC LIMIT 100`;
    }
    async messages(userId: string, id: string) {
        const conversations = await this.db.$queryRaw<
            any[]
        >`SELECT id FROM marketplace_conversations WHERE id = ${id}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
        if (!conversations.length)
            throw new NotFoundException("Conversation not found");
        return this.db
            .$queryRaw`SELECT id, conversation_id AS "conversationId", sender_id AS "senderId", body, created_at AS "createdAt" FROM marketplace_messages WHERE conversation_id = ${id}::uuid ORDER BY created_at DESC, id DESC LIMIT 100`;
    }
    async message(
        userId: string,
        conversationId: string,
        id: string,
        body: string,
    ) {
        return this.db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
            const conversations = await tx.$queryRaw<
                any[]
            >`SELECT id FROM marketplace_conversations WHERE id = ${conversationId}::uuid AND (buyer_id = ${userId}::uuid OR seller_id = ${userId}::uuid)`;
            if (!conversations.length)
                throw new NotFoundException("Conversation not found");
            const existing = await tx.$queryRaw<
                any[]
            >`SELECT id, conversation_id AS "conversationId", sender_id AS "senderId", body, created_at AS "createdAt" FROM marketplace_messages WHERE id = ${id}::uuid`;
            if (existing.length) {
                if (
                    existing[0].senderId !== userId ||
                    existing[0].conversationId !== conversationId ||
                    existing[0].body !== body
                )
                    throw new ConflictException("Message key already used");
                return existing[0];
            }
            const recent = await tx.$queryRaw<
                Array<{ body: string }>
            >`SELECT body FROM marketplace_messages WHERE sender_id = ${userId}::uuid AND conversation_id = ${conversationId}::uuid AND created_at > clock_timestamp() - INTERVAL '2 minutes' ORDER BY created_at DESC, id DESC LIMIT 5`;
            validateMessage(body, recent.map((item) => item.body).reverse());
            const counts = await tx.$queryRaw<
                Array<{ count: bigint }>
            >`SELECT count(*) AS count FROM marketplace_messages WHERE sender_id = ${userId}::uuid AND created_at > clock_timestamp() - INTERVAL '1 minute'`;
            if (counts[0].count >= 20n)
                throw new HttpException("Message rate limit exceeded", 429);
            const rows = await tx.$queryRaw<
                any[]
            >`INSERT INTO marketplace_messages (id, conversation_id, sender_id, body, created_at) VALUES (${id}::uuid, ${conversationId}::uuid, ${userId}::uuid, ${body}, clock_timestamp()) ON CONFLICT (id) DO NOTHING RETURNING id, conversation_id AS "conversationId", sender_id AS "senderId", body, created_at AS "createdAt"`;
            if (!rows.length)
                throw new ConflictException("Message key already used");
            return rows[0];
        });
    }
    async orders(userId: string) {
        return this.db
            .$queryRaw`SELECT o.id, o.order_code AS "orderCode", o.product_id AS "productId", o.buyer_id AS "buyerId", o.seller_id AS "sellerId", o.product_snapshot AS "productSnapshot", o.total_price AS "totalPrice", o.status, o.fulfillment_method AS "fulfillmentMethod", o.confirmed_at AS "confirmedAt", s.status AS "shipmentStatus", true AS simulated FROM orders o JOIN credit_purchases cp ON cp.order_id = o.id LEFT JOIN marketplace_shipments s ON s.order_id = o.id WHERE o.buyer_id = ${userId}::uuid OR o.seller_id = ${userId}::uuid ORDER BY o.confirmed_at DESC, o.id DESC LIMIT 100`;
    }
    async order(userId: string, id: string) {
        const rows = await this.db.$queryRaw<
            any[]
        >`SELECT o.id, o.order_code AS "orderCode", o.product_id AS "productId", o.buyer_id AS "buyerId", o.seller_id AS "sellerId", o.product_snapshot AS "productSnapshot", o.total_price AS "totalPrice", o.status, o.fulfillment_method AS "fulfillmentMethod", o.recipient_name AS "recipientName", o.recipient_phone AS "recipientPhone", o.delivery_address AS "deliveryAddress", o.meetup_location AS "meetupLocation", o.confirmed_at AS "confirmedAt", o.marketplace_offer_id AS "offerId", s.carrier, s.tracking_number AS "trackingNumber", s.status AS "shipmentStatus", s.shipped_at AS "shippedAt", s.delivered_at AS "deliveredAt", true AS simulated FROM orders o JOIN credit_purchases cp ON cp.order_id = o.id LEFT JOIN marketplace_shipments s ON s.order_id = o.id WHERE o.id = ${id}::uuid AND (o.buyer_id = ${userId}::uuid OR o.seller_id = ${userId}::uuid)`;
        if (!rows.length) throw new NotFoundException("Order not found");
        return rows[0];
    }
    async ship(userId: string, id: string, carrier: string, tracking: string) {
        return this.db.$transaction(async (tx) => {
            const rows = await tx.$queryRaw<
                any[]
            >`SELECT o.id, o.status, o.fulfillment_method AS "fulfillmentMethod" FROM orders o JOIN credit_purchases cp ON cp.order_id = o.id WHERE o.id = ${id}::uuid AND o.seller_id = ${userId}::uuid FOR UPDATE OF o`;
            if (!rows.length) throw new NotFoundException("Order not found");
            if (rows[0].fulfillmentMethod !== 1)
                throw new ConflictException("Order is not for shipping");
            if (rows[0].status !== "paid")
                throw new ConflictException("Order is not ready for shipping");
            const existing = await tx.$queryRaw<
                any[]
            >`SELECT carrier, tracking_number AS "trackingNumber", status FROM marketplace_shipments WHERE order_id = ${id}::uuid`;
            if (existing.length) {
                if (
                    existing[0].carrier !== carrier ||
                    existing[0].trackingNumber !== tracking
                )
                    throw new ConflictException("Shipment already recorded");
                return existing[0];
            }
            const shipment = await tx.$queryRaw<
                any[]
            >`INSERT INTO marketplace_shipments (order_id, carrier, tracking_number, status) VALUES (${id}::uuid, ${carrier}, ${tracking}, 'shipped') RETURNING carrier, tracking_number AS "trackingNumber", status`;
            return shipment[0];
        });
    }
    async deliver(userId: string, id: string) {
        return this.db.$transaction(async (tx) => {
            const rows = await tx.$queryRaw<
                any[]
            >`SELECT o.id FROM orders o JOIN credit_purchases cp ON cp.order_id = o.id WHERE o.id = ${id}::uuid AND o.buyer_id = ${userId}::uuid FOR UPDATE OF o`;
            if (!rows.length) throw new NotFoundException("Order not found");
            const shipment = await tx.$queryRaw<
                any[]
            >`UPDATE marketplace_shipments SET status = 'delivered', delivered_at = COALESCE(delivered_at, NOW()) WHERE order_id = ${id}::uuid RETURNING carrier, tracking_number AS "trackingNumber", status, delivered_at AS "deliveredAt"`;
            if (!shipment.length)
                throw new ConflictException("Order has not shipped");
            return shipment[0];
        });
    }
}
