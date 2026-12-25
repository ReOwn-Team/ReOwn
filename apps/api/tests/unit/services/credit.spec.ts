import { describe, expect, it } from "@jest/globals";
import {
    limitSchema,
    purchaseSchema,
    repaySchema,
} from "../../../src/credit/credit.schemas";
import { AdminGuard } from "../../../src/inspection/admin.guard";
import type { ExecutionContext } from "@nestjs/common";

const request = {
    productId: "6d9f7ae8-0b21-4010-a458-d475a527034e",
    idempotencyKey: "f410f086-a851-4b6f-bc49-94f9c79656a3",
    expectedPrice: 100,
    expectedPurchaseVersion: 0,
    installments: 3,
    fulfillment: "shipping",
    recipientName: "Buyer",
    recipientPhone: "123",
    address: "Street",
};
describe("simulated credit request security", () => {
    it("rejects extra and invalid monetary fields", () => {
        expect(
            limitSchema.safeParse({ creditLimit: -1, expectedCreditLimit: 0 })
                .success,
        ).toBe(false);
        expect(limitSchema.safeParse({ creditLimit: 10 }).success).toBe(false);
        expect(
            limitSchema.safeParse({ creditLimit: 10, expectedCreditLimit: -1 })
                .success,
        ).toBe(false);
        expect(
            limitSchema.safeParse({ creditLimit: 10, expectedCreditLimit: 0 })
                .success,
        ).toBe(true);
        expect(limitSchema.safeParse({ creditLimit: 1.5 }).success).toBe(false);
        expect(
            limitSchema.safeParse({
                creditLimit: 10,
                userId: request.productId,
            }).success,
        ).toBe(false);
        expect(purchaseSchema.safeParse({ ...request, price: 1 }).success).toBe(
            false,
        );
        expect(
            purchaseSchema.safeParse({ ...request, installments: 4 }).success,
        ).toBe(false);
        expect(
            purchaseSchema.safeParse({ ...request, expectedPrice: 1.5 })
                .success,
        ).toBe(false);
        expect(
            purchaseSchema.safeParse({ ...request, expectedPrice: undefined })
                .success,
        ).toBe(false);
        expect(
            purchaseSchema.safeParse({
                ...request,
                fulfillment: "meetup",
                meetupLocation: "Campus",
                address: undefined,
            }).success,
        ).toBe(false);
        expect(
            purchaseSchema.safeParse({
                ...request,
                expectedPurchaseVersion: -1,
            }).success,
        ).toBe(false);
        expect(
            purchaseSchema.safeParse({
                ...request,
                expectedPurchaseVersion: undefined,
            }).success,
        ).toBe(false);
        expect(purchaseSchema.safeParse(request).success).toBe(true);
        expect(repaySchema.safeParse({ idempotencyKey: "bad" }).success).toBe(
            false,
        );
    });
    it("uses the existing administrator role guard", () => {
        const context = (role: string) =>
            ({
                switchToHttp: () => ({
                    getRequest: () => ({ user: { role } }),
                }),
            }) as unknown as ExecutionContext;
        const guard = new AdminGuard();
        expect(guard.canActivate(context("admin"))).toBe(true);
        expect(() => guard.canActivate(context("user"))).toThrow();
    });
});
