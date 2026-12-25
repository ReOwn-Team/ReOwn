import {
    availableActions,
    canActorDo,
    canTransition,
    ORDER_TRANSITIONS,
} from "../../../src/orders/order-state";
import { ORDER_STATUSES } from "../../../src/dtos/order.dto";
import { computeReputation } from "../../../src/services/reputation";
import {
    PAYMENT_PROVIDERS,
    ENABLED_FULFILLMENT_METHODS,
} from "../../../src/orders/payment-provider";

describe("order state machine", () => {
    it("walks the happy path with the right actors", () => {
        expect(canTransition("confirm", "pending")).toBe(true);
        expect(canActorDo("confirm", "seller")).toBe(true);
        expect(canActorDo("confirm", "buyer")).toBe(false);
        expect(canTransition("handover", "confirmed")).toBe(true);
        expect(canActorDo("handover", "buyer")).toBe(false);
        expect(canTransition("receive", "handed_over")).toBe(true);
        expect(canActorDo("receive", "buyer")).toBe(true);
        expect(canActorDo("receive", "seller")).toBe(false);
    });

    it("never leaves a terminal state", () => {
        for (const terminal of ["completed", "cancelled", "disputed"]) {
            expect(availableActions(terminal, "buyer")).toEqual([]);
            expect(availableActions(terminal, "seller")).toEqual([]);
        }
    });

    it("only references known statuses and forbids skipping steps", () => {
        for (const t of Object.values(ORDER_TRANSITIONS)) {
            expect(ORDER_STATUSES).toContain(t.to);
            for (const from of t.from) expect(ORDER_STATUSES).toContain(from);
        }
        expect(canTransition("receive", "pending")).toBe(false);
        // completion requires the seller's handover
        expect(canTransition("receive", "confirmed")).toBe(false);
        expect(canTransition("cancel", "handed_over")).toBe(false);
        expect(canTransition("dispute", "pending")).toBe(false);
    });

    it("lists actions per actor", () => {
        expect(availableActions("pending", "seller").sort()).toEqual(["cancel", "confirm"]);
        expect(availableActions("pending", "buyer")).toEqual(["cancel"]);
        expect(availableActions("handed_over", "buyer").sort()).toEqual(["dispute", "receive"]);
    });

    it("never lets the buyer receive before the handover", () => {
        expect(availableActions("confirmed", "buyer").sort()).toEqual(["cancel", "dispute"]);
        expect(availableActions("confirmed", "seller")).not.toContain("receive");
    });

    it("stops offering confirm once the reservation lapsed", () => {
        const now = new Date("2026-12-01T00:00:00Z");
        const past = new Date(now.getTime() - 1);
        const future = new Date(now.getTime() + 1);
        expect(canTransition("confirm", "pending", { reservationExpiresAt: past, now })).toBe(false);
        expect(canTransition("confirm", "pending", { reservationExpiresAt: future, now })).toBe(true);
        expect(availableActions("pending", "seller", { reservationExpiresAt: past, now })).toEqual(["cancel"]);
    });

    it("enables only cash and meetup", () => {
        expect(Object.keys(PAYMENT_PROVIDERS)).toEqual(["cash"]);
        expect([...ENABLED_FULFILLMENT_METHODS]).toEqual(["meetup"]);
    });
});

describe("reputation", () => {
    it("has no score without reviews and is not reliable", () => {
        expect(computeReputation({ kycStatus: 0, ratings: [] })).toEqual({
            reviewCount: 0,
            averageRating: null,
            reliable: false,
            kycVerified: false,
            badges: [],
        });
    });
    it("averages real ratings and badges KYC only when verified", () => {
        const r = computeReputation({ kycStatus: 2, ratings: [5, 5, 4] });
        expect(r.averageRating).toBe(4.7);
        expect(r.reliable).toBe(true);
        expect(r.badges).toEqual(["kyc_verified", "top_rated"]);
        expect(computeReputation({ kycStatus: 1, ratings: [5] }).badges).toEqual([]);
        expect(computeReputation({ kycStatus: 3, ratings: [] }).kycVerified).toBe(false);
    });
});
