/**
 * Payment provider abstraction. Only "cash" (pay in person at the meetup) is
 * implemented; VNPay/MoMo/ZaloPay/bank transfer/installments are "in development".
 * To add a gateway: implement PaymentProvider, add the name to the PaymentMethod
 * enum (needs a migration), and register it in PAYMENT_PROVIDERS.
 */
export interface PaymentInitResult {
    providerPaymentId: string | null;
    /** Payment.status to store right after the order is placed. */
    status: "pending";
    expiresAt: Date | null;
}

export interface PaymentProvider {
    readonly name: string;
    initiate(input: { orderId: string; amount: number }): PaymentInitResult;
}

export class CashPaymentProvider implements PaymentProvider {
    readonly name = "cash";
    initiate(): PaymentInitResult {
        // Cash is collected face to face; nothing to call. Marked paid on handover receipt.
        return { providerPaymentId: null, status: "pending", expiresAt: null };
    }
}

export const PAYMENT_PROVIDERS: Readonly<Record<string, PaymentProvider>> = {
    cash: new CashPaymentProvider(),
};

export const PAYMENT_METHOD_IN_DEVELOPMENT = "PAYMENT_METHOD_IN_DEVELOPMENT";
export const FULFILLMENT_IN_DEVELOPMENT = "FULFILLMENT_IN_DEVELOPMENT";
/** Shipping needs a carrier and fee policy the project owner has not chosen yet. */
export const ENABLED_FULFILLMENT_METHODS = ["meetup"] as const;
