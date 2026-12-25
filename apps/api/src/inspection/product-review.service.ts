import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
    Optional,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { ProductStorageService } from "../storage/product-storage.service";
import { PushService } from "../push/push.service";
import { NotificationsService } from "../notifications/notifications.service";
import { ListingAlertsService } from "../notifications/listing-alerts.service";
import { freshExpiry } from "../services/listing-policy";
import {
    INSPECTION_PROMPT_VERSION,
    type InspectionSnapshot,
} from "./inspection-report";
import type { ListingCorrectionChanges } from "./inspection.schemas";
@Injectable()
export class ProductReviewService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: ProductStorageService,
        private readonly push: PushService,
        @Optional() private readonly notifications?: NotificationsService,
        @Optional() private readonly alerts?: ListingAlertsService,
    ) {}
    /** Written before private data is returned; a failed write returns nothing. */
    private audit(
        adminId: string,
        action: string,
        reviewId: string,
        metadata: { revision: number; imageId?: string },
    ) {
        return this.prisma.auditLog.create({
            data: {
                actorId: adminId,
                actorType: "admin",
                action,
                entityType: "product_review",
                entityId: reviewId,
                metadata,
            },
        });
    }
    async list(cursor?: string) {
        return this.prisma.productReview
            .findMany({
                where: {
                    status: "pending",
                    product: { deletedAt: null, reviewStatus: "pending" },
                },
                orderBy: { createdAt: "asc" },
                take: 50,
                ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
                select: {
                    id: true,
                    productId: true,
                    revision: true,
                    createdAt: true,
                    product: {
                        select: { title: true, sellerId: true, revision: true },
                    },
                    inspections: {
                        orderBy: { createdAt: "desc" },
                        take: 1,
                        select: { id: true, status: true, errorCode: true },
                    },
                },
            })
            .then((rows) =>
                rows.filter((row) => row.revision === row.product.revision),
            );
    }
    async detail(id: string, adminId: string) {
        const row = await this.prisma.productReview.findUnique({
            where: { id },
            include: {
                inspections: { orderBy: { createdAt: "asc" } },
                product: {
                    select: {
                        revision: true,
                        reviewStatus: true,
                        deletedAt: true,
                        moderationLockedAt: true,
                    },
                },
            },
        });
        if (!row || row.product.deletedAt) throw new NotFoundException();
        await this.audit(adminId, "admin.product_review.view", id, {
            revision: row.revision,
        });
        const snapshot = row.snapshot as unknown as InspectionSnapshot;
        const evidence = await this.prisma.productEvidence.findMany({
            where: {
                productId: row.productId,
                id: { in: snapshot.images.map((image) => image.id) },
            },
            select: {
                id: true,
                metadata: true,
                sha256: true,
                expiresAt: true,
                purgedAt: true,
                originalMime: true,
            },
        });
        // Storage keys are internal, not download URLs.
        return {
            ...row,
            snapshot: {
                ...snapshot,
                images: snapshot.images.map(({ objectKey, ...image }) => ({
                    ...image,
                    url: `/api/v1/admin/product-reviews/${id}/images/${image.id}`,
                })),
            },
            evidence,
        };
    }
    async image(
        reviewId: string,
        imageId: string,
        original: boolean,
        adminId: string,
    ) {
        const review = await this.prisma.productReview.findUnique({
            where: { id: reviewId },
            include: { product: { select: { deletedAt: true } } },
        });
        if (!review || review.product.deletedAt) throw new NotFoundException();
        const image = (
            review.snapshot as unknown as InspectionSnapshot
        ).images.find((item) => item.id === imageId);
        if (!image) throw new NotFoundException();
        if (!original)
            return {
                bytes: await this.storage.read(image.objectKey),
                mime: "image/webp",
            };
        const evidence = await this.prisma.productEvidence.findFirst({
            where: {
                id: imageId,
                productId: review.productId,
                expiresAt: { gt: new Date() },
                purgedAt: null,
            },
        });
        if (!evidence?.originalKey)
            throw new NotFoundException(
                "Original photo expired or unavailable",
            );
        await this.audit(
            adminId,
            "admin.product_review.original_viewed",
            reviewId,
            { revision: review.revision, imageId },
        );
        return {
            bytes: await this.storage.read(evidence.originalKey),
            mime: evidence.originalMime,
        };
    }
    async edit(
        id: string,
        revision: number,
        changes: ListingCorrectionChanges,
        note: string | undefined,
        adminId: string,
    ) {
        const result = await this.prisma.$transaction(async (tx) => {
            const review = await tx.productReview.findUnique({ where: { id } });
            if (!review) throw new NotFoundException();
            await tx.$queryRaw`SELECT id FROM products WHERE id=${review.productId}::uuid FOR UPDATE`;
            const product = await tx.product.findUnique({
                where: { id: review.productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.status === "sold" ||
                product.revision !== revision ||
                review.revision !== revision ||
                product.reviewStatus !== "pending" ||
                review.status !== "pending"
            )
                throw new ConflictException(
                    "Review revision is stale or already decided",
                );

            let categoryId: string | undefined;
            if (changes.category) {
                const category = await tx.category.findFirst({
                    where: { name: changes.category, isActive: true },
                    orderBy: { sortOrder: "asc" },
                    select: { id: true },
                });
                if (!category)
                    throw new BadRequestException("Category is unavailable");
                categoryId = category.id;
            }
            const { category: _category, ...metadata } = changes;
            if (product.moderationLockedAt)
                await this.auditUnlock(tx, adminId, product.id, id);
            const reviewedAt = new Date();
            await tx.product.update({
                where: { id: product.id },
                data: {
                    ...metadata,
                    ...(categoryId ? { categoryId } : {}),
                    status: "hidden",
                    reviewStatus: "seller_confirmation",
                    publishedAt: null,
                    moderationLockedAt: null,
                    moderationLockReportId: null,
                },
            });
            const edited = await tx.productReview.update({
                where: { id },
                data: {
                    status: "seller_confirmation",
                    reason: note ?? null,
                    reviewedBy: adminId,
                    reviewedAt,
                },
                select: {
                    id: true,
                    productId: true,
                    revision: true,
                    status: true,
                    reason: true,
                    reviewedBy: true,
                    reviewedAt: true,
                },
            });
            await tx.auditLog.create({
                data: {
                    actorId: adminId,
                    actorType: "admin",
                    action: "admin.product_review.edit",
                    entityType: "product_review",
                    entityId: id,
                    metadata: {
                        revision,
                        fields: Object.keys(changes).sort(),
                        noteProvided: !!note,
                    },
                },
            });
            return { value: edited, sellerId: product.sellerId };
        });
        void Promise.resolve().then(() => this.push.notifyReview(result.sellerId)).catch(() => undefined);
        return result.value;
    }
    async decide(
        id: string,
        revision: number,
        decision: "approve" | "reject",
        reason: string | undefined,
        adminId: string,
    ) {
        if (decision === "reject" && !reason?.trim())
            throw new BadRequestException("Rejection reason is required");
        const result = await this.prisma.$transaction(async (tx) => {
            const review = await tx.productReview.findUnique({ where: { id } });
            if (!review) throw new NotFoundException();
            await tx.$queryRaw`SELECT id FROM products WHERE id=${review.productId}::uuid FOR UPDATE`;
            const product = await tx.product.findUnique({
                where: { id: review.productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.status === "sold" ||
                product.revision !== revision ||
                review.revision !== revision ||
                product.reviewStatus !== "pending" ||
                review.status !== "pending"
            )
                throw new ConflictException(
                    "Review revision is stale or already decided",
                );
            const status = decision === "approve" ? "approved" : "rejected";
            let droppedFrom: number | null = null;
            let firstApproval = false;
            if (decision === "approve") {
                if (product.moderationLockedAt)
                    await this.auditUnlock(tx, adminId, product.id, id);
                const earlier = await tx.productReview.findFirst({
                    where: {
                        productId: product.id,
                        status: "approved",
                        revision: { lt: review.revision },
                    },
                    orderBy: { revision: "desc" },
                    select: { snapshot: true, reviewedAt: true },
                });
                firstApproval = !earlier;
                // A later seller price change is what followers last saw.
                const changed = earlier?.reviewedAt
                    ? await tx.productPriceChange.findFirst({
                          where: {
                              productId: product.id,
                              changedAt: { gt: earlier.reviewedAt },
                          },
                          orderBy: { changedAt: "desc" },
                          select: { newPrice: true },
                      })
                    : null;
                const before = Number(
                    changed?.newPrice ??
                        (earlier?.snapshot as { price?: unknown } | null)
                            ?.price,
                );
                if (Number.isFinite(before) && before > product.price)
                    droppedFrom = before;
            }
            await tx.product.update({
                where: { id: product.id },
                data: {
                    reviewStatus: status,
                    status: decision === "approve" ? "published" : "hidden",
                    publishedAt: decision === "approve" ? new Date() : null,
                    ...(decision === "approve"
                        ? {
                              ...freshExpiry(),
                              moderationLockedAt: null,
                              moderationLockReportId: null,
                          }
                        : {}),
                },
            });
            const updated = await tx.productReview.update({
                where: { id },
                data: {
                    status,
                    reason: reason?.trim() ?? null,
                    reviewedBy: adminId,
                    reviewedAt: new Date(),
                },
                select: {
                    id: true,
                    productId: true,
                    revision: true,
                    status: true,
                    reason: true,
                    reviewedBy: true,
                    reviewedAt: true,
                },
            });
            return {
                value: updated,
                sellerId: product.sellerId,
                product: {
                    id: product.id,
                    title: product.title,
                    price: product.price,
                },
                droppedFrom,
                firstApproval,
            };
        });
        void Promise.resolve().then(() => this.push.notifyReview(result.sellerId)).catch(() => undefined);
        await this.notifyDecision(result, decision, reason);
        if (result.firstApproval)
            await this.alerts?.listingApproved(result.product.id);
        return result.value;
    }
    private async notifyDecision(
        result: {
            sellerId: string;
            product: { id: string; title: string; price: number };
            droppedFrom: number | null;
        },
        decision: "approve" | "reject",
        reason: string | undefined,
    ) {
        if (!this.notifications) return;
        const { product } = result;
        await this.notifications.notify(result.sellerId, "moderation", {
            title:
                decision === "approve"
                    ? "Tin đăng đã được duyệt"
                    : "Tin đăng bị từ chối",
            body:
                decision === "approve"
                    ? `Tin "${product.title}" đã được đăng công khai.`
                    : `Tin "${product.title}" chưa được duyệt${reason?.trim() ? `: ${reason.trim()}` : "."}`,
            href: "/listings",
            productId: product.id,
        });
        if (result.droppedFrom !== null)
            await this.alerts?.priceDropped(
                product.id,
                result.droppedFrom,
                product.price,
            );
    }
    private auditUnlock(
        tx: Pick<PrismaService, "auditLog">,
        adminId: string,
        productId: string,
        reviewId: string,
    ) {
        return tx.auditLog.create({
            data: {
                actorId: adminId,
                actorType: "admin",
                action: "admin.product.unlock",
                entityType: "product",
                entityId: productId,
                metadata: { reviewId },
            },
        });
    }
    async retry(id: string) {
        return this.prisma.$transaction(async (tx) => {
            const review = await tx.productReview.findUnique({ where: { id } });
            if (!review) throw new NotFoundException();
            await tx.$queryRaw`SELECT id FROM products WHERE id=${review.productId}::uuid FOR UPDATE`;
            const product = await tx.product.findUnique({
                where: { id: review.productId },
            });
            if (
                !product ||
                product.deletedAt ||
                product.revision !== review.revision ||
                review.status !== "pending"
            )
                throw new ConflictException("Review is no longer current");
            if (
                await tx.productInspection.count({
                    where: {
                        reviewId: id,
                        status: { in: ["queued", "processing"] },
                    },
                })
            )
                throw new ConflictException("An inspection is already queued");
            return tx.productInspection.create({
                data: {
                    reviewId: id,
                    promptVersion: INSPECTION_PROMPT_VERSION,
                },
            });
        });
    }
}
