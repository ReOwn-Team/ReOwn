import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
    BUMP_COOLDOWN_MS,
    RENEW_EXTENSION_MS,
    RENEW_WINDOW_MS,
} from "../dtos/listing-management.dto";
import { PUBLIC_REVIEW_STATUSES } from "./product-catalog";

type Row = {
    id: string;
    status: string;
    reviewStatus: string;
    price: number;
    bumpedAt: Date | null;
    expiresAt: Date | null;
    publishedAt: Date | null;
};

/**
 * Seller-side listing actions. Every method locks the row and looks it up by
 * `{ id, sellerId, deletedAt: null }`, so another seller's listing is
 * indistinguishable from a missing one (404, no IDOR oracle).
 */
@Injectable()
export class ListingManagementService {
    constructor(private readonly prisma: PrismaService) {}

    private async owned(
        tx: Pick<PrismaService, "$queryRaw" | "product">,
        id: string,
        sellerId: string,
    ): Promise<Row> {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
        const row = await tx.product.findFirst({
            where: { id, sellerId, deletedAt: null },
            select: {
                id: true,
                status: true,
                reviewStatus: true,
                price: true,
                bumpedAt: true,
                expiresAt: true,
                publishedAt: true,
            },
        });
        if (!row) throw new NotFoundException("Listing not found");
        return row;
    }

    private requireLive(row: Row) {
        if (row.status !== "published")
            throw new ConflictException("Only visible listings can do this");
        if (!PUBLIC_REVIEW_STATUSES.includes(row.reviewStatus))
            throw new ConflictException("Listing must be approved by an administrator");
    }

    /** Đẩy tin: move the listing to the top of "new"; one bump per cooldown. */
    async bump(id: string, sellerId: string, now = new Date()) {
        return this.prisma.$transaction(async (tx) => {
            const row = await this.owned(tx, id, sellerId);
            this.requireLive(row);
            if (row.bumpedAt) {
                const next = new Date(row.bumpedAt.getTime() + BUMP_COOLDOWN_MS);
                if (next > now)
                    throw new ConflictException({
                        message: "Listing was bumped recently",
                        nextBumpAt: next.toISOString(),
                    });
            }
            await tx.product.update({
                where: { id },
                data: { bumpedAt: now, publishedAt: now },
            });
            return {
                id,
                bumpedAt: now.toISOString(),
                nextBumpAt: new Date(now.getTime() + BUMP_COOLDOWN_MS).toISOString(),
            };
        });
    }

    /** Gia hạn: only inside the renewal window (or with no expiry recorded yet). */
    async renew(id: string, sellerId: string, now = new Date()) {
        return this.prisma.$transaction(async (tx) => {
            const row = await this.owned(tx, id, sellerId);
            this.requireLive(row);
            if (
                row.expiresAt &&
                row.expiresAt.getTime() - now.getTime() > RENEW_WINDOW_MS
            )
                throw new ConflictException({
                    message: "Listing is not close to expiring",
                    renewableFrom: new Date(
                        row.expiresAt.getTime() - RENEW_WINDOW_MS,
                    ).toISOString(),
                });
            const base = row.expiresAt && row.expiresAt > now ? row.expiresAt : now;
            const expiresAt = new Date(base.getTime() + RENEW_EXTENSION_MS);
            await tx.product.update({ where: { id }, data: { expiresAt } });
            return { id, expiresAt: expiresAt.toISOString() };
        });
    }

    /** Đánh dấu đã bán. Idempotent; sold listings stay sold. */
    async markSold(id: string, sellerId: string, now = new Date()) {
        return this.prisma.$transaction(async (tx) => {
            const row = await this.owned(tx, id, sellerId);
            if (row.status === "sold") return { id, status: "sold" as const };
            await tx.product.update({
                where: { id },
                data: { status: "sold", soldAt: now },
            });
            return { id, status: "sold" as const, soldAt: now.toISOString() };
        });
    }

    /** Sửa giá. Records the change so favorites can later detect a drop. */
    async changePrice(id: string, sellerId: string, price: number) {
        return this.prisma.$transaction(async (tx) => {
            const row = await this.owned(tx, id, sellerId);
            if (row.status === "sold")
                throw new ConflictException("Sold listings cannot change price");
            if (row.price === price)
                throw new BadRequestException("Price is unchanged");
            await tx.product.update({ where: { id }, data: { price } });
            await tx.productPriceChange.create({
                data: { productId: id, oldPrice: row.price, newPrice: price },
            });
            return { id, price, previousPrice: row.price };
        });
    }

    async priceHistory(id: string, sellerId: string) {
        await this.ownedReadOnly(id, sellerId);
        const rows = await this.prisma.productPriceChange.findMany({
            where: { productId: id },
            orderBy: { changedAt: "desc" },
            take: 50,
        });
        return {
            items: rows.map((r) => ({
                oldPrice: r.oldPrice,
                newPrice: r.newPrice,
                changedAt: r.changedAt.toISOString(),
            })),
        };
    }

    /** Owner stats: views, favorites, and what the seller may do right now. */
    async stats(id: string, sellerId: string, now = new Date()) {
        const row = await this.prisma.product.findFirst({
            where: { id, sellerId, deletedAt: null },
            select: {
                id: true,
                status: true,
                reviewStatus: true,
                viewCount: true,
                bumpedAt: true,
                expiresAt: true,
            },
        });
        if (!row) throw new NotFoundException("Listing not found");
        const favorites = await this.prisma.favorite.count({
            where: { productId: id },
        });
        const live =
            row.status === "published" &&
            PUBLIC_REVIEW_STATUSES.includes(row.reviewStatus);
        const nextBumpAt = row.bumpedAt
            ? new Date(row.bumpedAt.getTime() + BUMP_COOLDOWN_MS)
            : null;
        return {
            id,
            viewCount: row.viewCount,
            favoriteCount: favorites,
            expiresAt: row.expiresAt?.toISOString() ?? null,
            nextBumpAt: nextBumpAt?.toISOString() ?? null,
            canBump: live && (!nextBumpAt || nextBumpAt <= now),
            canRenew:
                live &&
                (!row.expiresAt ||
                    row.expiresAt.getTime() - now.getTime() <= RENEW_WINDOW_MS),
        };
    }

    private async ownedReadOnly(id: string, sellerId: string) {
        const row = await this.prisma.product.findFirst({
            where: { id, sellerId, deletedAt: null },
            select: { id: true },
        });
        if (!row) throw new NotFoundException("Listing not found");
    }

    /**
     * Price drops after `since`, for the favorites/notification code to call.
     * Returns the largest recorded drop per product (new < old only).
     */
    async priceDropsSince(productIds: string[], since: Date) {
        if (!productIds.length) return [];
        const rows = await this.prisma.productPriceChange.findMany({
            where: { productId: { in: productIds }, changedAt: { gt: since } },
            orderBy: { changedAt: "desc" },
        });
        const out = new Map<string, { productId: string; oldPrice: number; newPrice: number; changedAt: string }>();
        for (const r of rows) {
            if (r.newPrice >= r.oldPrice || out.has(r.productId)) continue;
            out.set(r.productId, {
                productId: r.productId,
                oldPrice: r.oldPrice,
                newPrice: r.newPrice,
                changedAt: r.changedAt.toISOString(),
            });
        }
        return [...out.values()];
    }
}
