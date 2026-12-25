import type { Prisma } from "../generated/prisma/client";

export const installmentSelect = {
    id: true, planId: true, sequenceNumber: true, dueAt: true, principalAmount: true,
    feeAmount: true, amountDue: true, amountPaid: true, status: true, paidAt: true,
} satisfies Prisma.InstallmentSelect;
export const planSelect = {
    id: true, orderId: true, principalAmount: true, financingFee: true, status: true, acceptedAt: true, isSimulated: true,
    installments: { select: installmentSelect, orderBy: { sequenceNumber: "asc" } },
} satisfies Prisma.InstallmentPlanSelect;
export const creditOrderSelect = {
    id: true, orderCode: true, productId: true, buyerId: true, sellerId: true, totalPrice: true, status: true,
    installmentPlans: { select: planSelect },
} satisfies Prisma.OrderSelect;
export const creditPlanSelect = {
    ...planSelect,
    order: { select: { id: true, orderCode: true, productId: true, sellerId: true, totalPrice: true, status: true } },
} satisfies Prisma.InstallmentPlanSelect;
export const creditSalesSummarySelect = {
    id: true, orderCode: true, productId: true, buyerId: true, sellerId: true, totalPrice: true, status: true,
    confirmedAt: true,
    simulatedPayout: { select: { amount: true, status: true, paidAt: true } },
} satisfies Prisma.OrderSelect;
export function walletView(wallet: { creditLimit: number; outstanding: number } | null) {
    const creditLimit = wallet?.creditLimit ?? 0;
    const outstanding = wallet?.outstanding ?? 0;
    return { creditLimit, outstanding, available: creditLimit - outstanding, currency: "VND" as const, simulated: true as const };
}
export const ownCreditPlans = (userId: string) => ({
    provider: "simulated_credit", isSimulated: true,
    order: { buyerId: userId, creditPurchase: { isNot: null } },
}) satisfies Prisma.InstallmentPlanWhereInput;
