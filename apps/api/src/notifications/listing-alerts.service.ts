import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { PUBLIC_REVIEW_STATUSES } from "../services/product-catalog";
import { SavedSearchesService } from "../services/saved-searches.service";
import { NotificationsService } from "./notifications.service";

/**
 * Notifications about a listing for people other than its seller. Call after
 * the change is committed; nothing here throws.
 */
@Injectable()
export class ListingAlertsService {
    private readonly logger = new Logger(ListingAlertsService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly notifications: NotificationsService,
        private readonly searches: SavedSearchesService,
    ) {}

    private visible(productId: string) {
        return this.prisma.product.findFirst({
            where: {
                id: productId,
                deletedAt: null,
                status: "published",
                reviewStatus: { in: PUBLIC_REVIEW_STATUSES },
            },
            include: { category: { select: { name: true } } },
        });
    }

    /** For a listing's first approval: tell owners of matching saved searches. */
    async listingApproved(productId: string): Promise<void> {
        try {
            const product = await this.visible(productId);
            if (!product) return;
            const hits = await this.searches.matchNewListing({
                sellerId: product.sellerId,
                title: product.title,
                description: product.description,
                category: product.category.name,
                condition: product.condition,
                price: product.price,
                location: product.location,
            });
            await this.notifications.notifyMany(
                hits.map((hit) => hit.userId),
                "saved_search_match",
                {
                    title: "Có tin mới khớp tìm kiếm đã lưu",
                    body: `"${product.title}" vừa được đăng.`,
                    href: `/products/${product.slug}`,
                    productId,
                },
            );
        } catch {
            this.logger.warn("Could not send saved search alerts");
        }
    }

    /** Tell the people who saved a visible listing that it got cheaper. */
    async priceDropped(
        productId: string,
        oldPrice: number,
        newPrice: number,
    ): Promise<void> {
        try {
            const product = await this.visible(productId);
            if (!product) return;
            const fans = await this.prisma.favorite.findMany({
                where: { productId, userId: { not: product.sellerId } },
                select: { userId: true },
                take: 1000,
            });
            await this.notifications.notifyMany(
                fans.map((fan) => fan.userId),
                "price_drop",
                {
                    title: "Tin bạn lưu vừa giảm giá",
                    body: `"${product.title}" giảm từ ${oldPrice.toLocaleString("vi-VN")}đ xuống ${newPrice.toLocaleString("vi-VN")}đ.`,
                    href: `/products/${product.slug}`,
                    productId,
                    oldPrice,
                    newPrice,
                },
            );
        } catch {
            this.logger.warn("Could not send price drop alerts");
        }
    }
}
