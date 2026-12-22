import {
    ConflictException,
    Injectable,
    UnauthorizedException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { PasswordProvider } from "../providers/password.provider";
import { ACTIVE_USER_STATUS } from "../models/user.model";
import { PasswordAttemptStore } from "../otp/password-attempt.store";
import { SessionsService } from "./sessions.service";

export const DELETED_USER_STATUS = "deleted";
/** Orders in these states still involve a counterparty, so deletion waits. */
export const OPEN_ORDER_STATUSES = [
    "pending",
    "confirmed",
    "handed_over",
    "disputed",
];
const EXPORT_LIMIT = 5000;

/**
 * Data-subject rights (Nghị định 13/2023/NĐ-CP): export of personal data and
 * account erasure. Erasure anonymises the user row in place, because orders,
 * reviews and reports of the counterparties must keep a valid reference; all
 * data that only matters to the user is removed.
 */
@Injectable()
export class AccountService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly passwords: PasswordProvider,
        private readonly sessions: SessionsService,
        private readonly attempts: PasswordAttemptStore,
    ) {}

    /** Everything we hold about the caller, never the password hash or other users' secrets. */
    async exportData(userId: string) {
        const take = EXPORT_LIMIT;
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                displayName: true,
                email: true,
                emailVerified: true,
                phone: true,
                phoneVerified: true,
                kycStatus: true,
                role: true,
                status: true,
                createdAt: true,
            },
        });
        if (!user || user.status !== ACTIVE_USER_STATUS)
            throw new UnauthorizedException("Account is unavailable");
        const own = { userId };
        const [
            addresses,
            favorites,
            products,
            ordersAsBuyer,
            ordersAsSeller,
            reviewsWritten,
            reviewsReceived,
            reports,
            messages,
            notifications,
            savedSearches,
            blocks,
        ] = await Promise.all([
            this.prisma.address.findMany({ where: own, take }),
            this.prisma.favorite.findMany({
                where: own,
                select: { productId: true, createdAt: true },
                take,
            }),
            this.prisma.product.findMany({
                where: { sellerId: userId },
                select: {
                    id: true,
                    title: true,
                    description: true,
                    price: true,
                    status: true,
                    createdAt: true,
                    deletedAt: true,
                },
                take,
            }),
            this.prisma.order.findMany({ where: { buyerId: userId }, take }),
            this.prisma.order.findMany({ where: { sellerId: userId }, take }),
            this.prisma.review.findMany({ where: { reviewerId: userId }, take }),
            this.prisma.review.findMany({ where: { revieweeId: userId }, take }),
            this.prisma.report.findMany({
                where: { reporterId: userId },
                select: {
                    id: true,
                    reasonCode: true,
                    description: true,
                    status: true,
                    createdAt: true,
                },
                take,
            }),
            this.prisma.message.findMany({
                where: { senderId: userId },
                select: {
                    id: true,
                    conversationId: true,
                    body: true,
                    createdAt: true,
                },
                take,
            }),
            this.prisma.notification.findMany({ where: own, take }),
            this.prisma.savedSearch.findMany({ where: own, take }),
            this.prisma.block.findMany({
                where: { blockerId: userId },
                select: { blockedId: true, createdAt: true },
                take,
            }),
        ]);
        return {
            exportedAt: new Date().toISOString(),
            profile: user,
            addresses,
            favorites,
            products,
            orders: [...ordersAsBuyer, ...ordersAsSeller],
            reviewsWritten,
            reviewsReceived,
            reports,
            messages,
            notifications,
            savedSearches,
            blocks,
        };
    }

    async deleteAccount(userId: string, password: string): Promise<void> {
        await this.attempts.assertAllowed(userId);
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { passwordHash: true, status: true },
        });
        // Always run the hash check (dummy hash when the user is missing).
        const valid = await this.passwords.verify(password, user?.passwordHash);
        if (!user || user.status !== ACTIVE_USER_STATUS)
            throw new UnauthorizedException("Account is unavailable");
        if (!valid) {
            await this.attempts.recordFailure(userId);
            throw new UnprocessableEntityException({
                statusCode: 422,
                error: "CURRENT_PASSWORD_INVALID",
                message: "Password is incorrect",
            });
        }
        await this.attempts.clear(userId);
        const unusable = `!${randomBytes(32).toString("hex")}`;
        await this.prisma.$transaction(
            async (tx) => {
                const open = await tx.order.count({
                    where: {
                        OR: [{ buyerId: userId }, { sellerId: userId }],
                        status: { in: OPEN_ORDER_STATUSES },
                    },
                });
                if (open > 0)
                    throw new ConflictException({
                        statusCode: 409,
                        error: "OPEN_ORDERS",
                        message:
                            "Hoàn tất hoặc huỷ các đơn hàng đang xử lý trước khi xoá tài khoản.",
                    });
                const now = new Date();
                await tx.product.updateMany({
                    where: { sellerId: userId, deletedAt: null },
                    data: { deletedAt: now },
                });
                await tx.message.updateMany({
                    where: { senderId: userId },
                    data: { body: "", imageKeys: [] },
                });
                await tx.favorite.deleteMany({ where: { userId } });
                await tx.address.deleteMany({ where: { userId } });
                await tx.pushSubscription.deleteMany({ where: { userId } });
                await tx.notification.deleteMany({ where: { userId } });
                await tx.savedSearch.deleteMany({ where: { userId } });
                await tx.block.deleteMany({ where: { blockerId: userId } });
                await tx.user.update({
                    where: { id: userId },
                    data: {
                        status: DELETED_USER_STATUS,
                        displayName: "Người dùng đã xoá",
                        avatarKey: null,
                        email: `deleted+${userId}@deleted.invalid`,
                        phone: `deleted-${userId}`,
                        emailVerified: 0,
                        phoneVerified: 0,
                        passwordHash: unusable,
                    },
                });
                await this.sessions.revokeAllForUser(userId, undefined, tx);
            },
            { isolationLevel: "ReadCommitted" },
        );
    }
}
