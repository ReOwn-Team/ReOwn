import type { CreditService } from "./credit.service";

export function installmentView(i: {
    id: string;
    planId: string;
    sequenceNumber: number;
    dueAt: Date;
    principalAmount: number;
    feeAmount: number;
    amountDue: number;
    amountPaid: number | null;
    status: string;
    paidAt: Date | null;
}) {
    const {
        id,
        planId,
        sequenceNumber,
        dueAt,
        principalAmount,
        feeAmount,
        amountDue,
        amountPaid,
        status,
        paidAt,
    } = i;
    return {
        id,
        planId,
        sequenceNumber,
        dueAt,
        principalAmount,
        feeAmount,
        amountDue,
        amountPaid,
        status,
        paidAt,
    };
}
export function planView(p: {
    id: string;
    orderId: string;
    principalAmount: number;
    financingFee: number;
    status: number;
    acceptedAt: Date;
    installments: Parameters<typeof installmentView>[0][];
}) {
    return {
        id: p.id,
        orderId: p.orderId,
        principalAmount: p.principalAmount,
        financingFee: p.financingFee,
        status: p.status,
        acceptedAt: p.acceptedAt,
        installments: p.installments.map(installmentView),
    };
}

export function orderView(o: Awaited<ReturnType<CreditService["purchase"]>>) {
    return {
        id: o.id,
        orderCode: o.orderCode,
        productId: o.productId,
        buyerId: o.buyerId,
        sellerId: o.sellerId,
        totalPrice: o.totalPrice,
        status: o.status,
        simulated: true,
        installmentPlans: o.installmentPlans.map(planView),
    };
}
