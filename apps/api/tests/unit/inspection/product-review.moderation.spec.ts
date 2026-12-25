import { describe, expect, it, jest } from "@jest/globals";
import { ProductReviewService } from "../../../src/inspection/product-review.service";
import type { PrismaService } from "../../../src/prisma/prisma.service";

const reviewId = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";
const adminId = "33333333-3333-4333-8333-333333333333";
const imageId = "44444444-4444-4444-8444-444444444444";
const fn = (value?: unknown) =>
    jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue(value);

function setup(locked: boolean, approvedBefore: unknown = null) {
    const review = {
        id: reviewId,
        productId,
        revision: 2,
        status: "pending",
        snapshot: { images: [{ id: imageId, objectKey: "k" }] },
        product: { deletedAt: null },
    };
    const tx = {
        $queryRaw: fn([]),
        productReview: {
            findUnique: fn(review),
            findFirst: fn(approvedBefore),
            update: fn({ id: reviewId }),
        },
        product: {
            findUnique: fn({
                id: productId,
                sellerId: "seller",
                title: "t",
                price: 80,
                revision: 2,
                status: "hidden",
                reviewStatus: "pending",
                deletedAt: null,
                moderationLockedAt: locked ? new Date() : null,
            }),
            update: fn({}),
        },
        productPriceChange: { findFirst: fn({ newPrice: 80 }) },
        productEvidence: {
            findFirst: fn({ originalKey: "key", originalMime: "image/jpeg" }),
            findMany: fn([]),
        },
        auditLog: { create: fn({}) },
    };
    const prisma = { ...tx, $transaction: async (work: any) => work(tx) };
    const storage = { read: fn(Buffer.from("x")) };
    const alerts = { listingApproved: fn(), priceDropped: fn() };
    const service = new ProductReviewService(
        prisma as unknown as PrismaService,
        storage as never,
        { notifyReview: fn() } as never,
        undefined,
        undefined,
    );
    const withAlerts = new ProductReviewService(
        prisma as unknown as PrismaService,
        storage as never,
        { notifyReview: fn() } as never,
        { notify: fn() } as never,
        alerts as never,
    );
    return { tx, storage, alerts, service, withAlerts };
}

describe("private review access", () => {
    it("records detail and original views without keys or photo metadata", async () => {
        const { tx, service } = setup(false);
        await service.detail(reviewId, adminId);
        await service.image(reviewId, imageId, true, adminId);
        const entries = tx.auditLog.create.mock.calls.map((call) => call[0].data);
        expect(entries.map((entry: any) => entry.action)).toEqual([
            "admin.product_review.view",
            "admin.product_review.original_viewed",
        ]);
        expect(entries[1].metadata).toEqual({ revision: 2, imageId });
    });

    it("returns nothing when the access cannot be recorded", async () => {
        const { tx, storage, service } = setup(false);
        tx.auditLog.create.mockRejectedValue(new Error("audit down"));
        await expect(service.detail(reviewId, adminId)).rejects.toThrow("audit down");
        await expect(service.image(reviewId, imageId, true, adminId)).rejects.toThrow("audit down");
        expect(storage.read).not.toHaveBeenCalled();
    });
});

describe("administrator decisions", () => {
    it("approval clears the lock, starts the listing period and alerts once", async () => {
        const { tx, alerts, withAlerts } = setup(true);
        await withAlerts.decide(reviewId, 2, "approve", undefined, adminId);
        expect(tx.product.update.mock.calls[0][0].data).toMatchObject({
            status: "published",
            moderationLockedAt: null,
            moderationLockReportId: null,
            expiresAt: expect.any(Date),
        });
        expect(tx.auditLog.create.mock.calls[0][0].data.action).toBe("admin.product.unlock");
        expect(alerts.listingApproved).toHaveBeenCalledWith(productId);
    });

    it("rejection keeps the lock", async () => {
        const { tx, alerts, withAlerts } = setup(true);
        await withAlerts.decide(reviewId, 2, "reject", "no", adminId);
        expect(tx.product.update.mock.calls[0][0].data).not.toHaveProperty("moderationLockedAt");
        expect(alerts.listingApproved).not.toHaveBeenCalled();
    });

    it("does not repeat alerts for a listing that was already approved", async () => {
        const { alerts, withAlerts } = setup(false, {
            snapshot: { price: 100 },
            reviewedAt: new Date(),
        });
        await withAlerts.decide(reviewId, 2, "approve", undefined, adminId);
        expect(alerts.listingApproved).not.toHaveBeenCalled();
        // The seller's own price change (to 80) was already announced.
        expect(alerts.priceDropped).not.toHaveBeenCalled();
    });
});
