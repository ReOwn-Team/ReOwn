import { ProductReviewService } from "../../../src/inspection/product-review.service";
import { PrismaService } from "../../../src/prisma/prisma.service";
import { ProductStorageService } from "../../../src/storage/product-storage.service";
import { PushService } from "../../../src/push/push.service";

const sellerId = "seller";
function setup() {
    const tx = {
        $queryRaw: jest.fn(),
        productReview: { findUnique: jest.fn().mockResolvedValue({ productId: "product", revision: 1, status: "pending" }), update: jest.fn().mockResolvedValue({ id: "review" }) },
        product: { findUnique: jest.fn().mockResolvedValue({ id: "product", sellerId, revision: 1, status: "hidden", reviewStatus: "pending", deletedAt: null }), update: jest.fn() },
        auditLog: { create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (fn) => fn(tx)) };
    const push = { notifyReview: jest.fn().mockRejectedValue(new Error("delivery failure")) };
    const service = new ProductReviewService(prisma as unknown as PrismaService, {} as ProductStorageService, push as unknown as PushService);
    return { service, prisma, push };
}
describe("review push notifications", () => {
    it.each(["approve", "reject"] as const)("notifies the seller after a successful %s", async (decision) => {
        const { service, push } = setup();
        await expect(service.decide("review", 1, decision, "reason", "admin")).resolves.toEqual({ id: "review" });
        await Promise.resolve();
        expect(push.notifyReview).toHaveBeenCalledWith(sellerId);
    });
    it("notifies after a successful edit", async () => {
        const { service, push } = setup();
        await expect(service.edit("review", 1, { title: "changed" }, undefined, "admin")).resolves.toEqual({ id: "review" });
        await Promise.resolve();
        expect(push.notifyReview).toHaveBeenCalledWith(sellerId);
    });
    it("does not notify if commit fails", async () => {
        const { service, prisma, push } = setup();
        prisma.$transaction.mockImplementationOnce(async (fn) => { await fn({ $queryRaw: jest.fn(), productReview: { findUnique: jest.fn().mockResolvedValue({ productId: "product", revision: 1, status: "pending" }), update: jest.fn() }, product: { findUnique: jest.fn().mockResolvedValue({ id: "product", sellerId, revision: 1, status: "hidden", reviewStatus: "pending" }), update: jest.fn() } }); throw new Error("commit failed"); });
        await expect(service.decide("review", 1, "approve", undefined, "admin")).rejects.toThrow("commit failed");
        expect(push.notifyReview).not.toHaveBeenCalled();
    });
});
