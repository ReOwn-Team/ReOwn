import {
    ConflictException,
    Injectable,
    NotFoundException,
    Optional,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { UserProfile } from "../models/user.model";
import type { CreateReviewInput } from "../dtos/review.dto";
import { NotificationsService } from "../notifications/notifications.service";
import { computeReputation, REVIEW_VISIBLE as VISIBLE } from "./reputation";
import { KeywordFilterService } from "./keyword-filter.service";

@Injectable()
export class ReviewsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly keywords: KeywordFilterService,
        @Optional() private readonly notifications?: NotificationsService,
    ) {}

    /** Two-way review of a completed order. One review per participant per order. */
    async create(user: UserProfile, orderId: string, input: CreateReviewInput) {
        const order = await this.prisma.order.findFirst({
            where: {
                id: orderId,
                OR: [{ buyerId: user.id }, { sellerId: user.id }],
            },
            select: { id: true, status: true, buyerId: true, sellerId: true },
        });
        if (!order) throw new NotFoundException("Order not found");
        if (order.status !== "completed")
            throw new ConflictException({
                statusCode: 409,
                error: "ORDER_NOT_COMPLETED",
                message: "Chỉ đánh giá được sau khi giao dịch hoàn tất.",
            });
        await this.keywords.assertAllowed(input.comment);
        const revieweeId =
            order.buyerId === user.id ? order.sellerId : order.buyerId;
        try {
            const row = await this.prisma.review.create({
                data: {
                    orderId,
                    reviewerId: user.id,
                    revieweeId,
                    rating: input.rating,
                    comment: input.comment,
                    status: VISIBLE,
                },
            });
            await this.notifications?.notify(revieweeId, "review_received", {
                title: "Bạn nhận được một đánh giá mới",
                body: `${user.displayName} đã đánh giá bạn ${input.rating}/5 sao.`,
                href: `/sellers/${revieweeId}`,
                orderId,
                rating: input.rating,
            });
            return this.serialize(row, user.displayName);
        } catch (error) {
            if ((error as { code?: string }).code === "P2002")
                throw new ConflictException({
                    statusCode: 409,
                    error: "REVIEW_EXISTS",
                    message: "Bạn đã đánh giá giao dịch này.",
                });
            throw error;
        }
    }

    private serialize(
        row: {
            id: string;
            orderId: string;
            reviewerId: string;
            revieweeId: string;
            rating: number;
            comment: string;
            createdAt: Date;
        },
        reviewerName: string,
    ) {
        return {
            id: row.id,
            orderId: row.orderId,
            reviewerId: row.reviewerId,
            revieweeId: row.revieweeId,
            reviewerName,
            rating: row.rating,
            comment: row.comment,
            createdAt: row.createdAt.toISOString(),
        };
    }

    /** Reviews on one order, visible only to its two participants. */
    async forOrder(user: UserProfile, orderId: string) {
        const order = await this.prisma.order.findFirst({
            where: {
                id: orderId,
                OR: [{ buyerId: user.id }, { sellerId: user.id }],
            },
            select: { id: true },
        });
        if (!order) throw new NotFoundException("Order not found");
        const rows = await this.prisma.review.findMany({
            where: { orderId },
            include: { reviewer: { select: { displayName: true } } },
            orderBy: { createdAt: "asc" },
        });
        return rows.map((r) => this.serialize(r, r.reviewer.displayName));
    }

    /** Public: reputation summary and latest visible reviews for a user. */
    async forUser(userId: string, limit: number) {
        const user = await this.prisma.user.findFirst({
            where: { id: userId, status: "active" },
            select: { id: true, displayName: true, kycStatus: true },
        });
        if (!user) throw new NotFoundException("User not found");
        const [ratings, rows] = await Promise.all([
            this.prisma.review.findMany({
                where: { revieweeId: userId, status: VISIBLE },
                select: { rating: true },
            }),
            this.prisma.review.findMany({
                where: { revieweeId: userId, status: VISIBLE },
                include: { reviewer: { select: { displayName: true } } },
                orderBy: { createdAt: "desc" },
                take: limit,
            }),
        ]);
        return {
            user: { id: user.id, displayName: user.displayName },
            reputation: computeReputation({
                kycStatus: user.kycStatus,
                ratings: ratings.map((r) => r.rating),
            }),
            // Order and reviewer ids are only returned to the two participants.
            reviews: rows.map((r) => {
                const { orderId, reviewerId, ...review } = this.serialize(
                    r,
                    r.reviewer.displayName,
                );
                return review;
            }),
        };
    }
}
