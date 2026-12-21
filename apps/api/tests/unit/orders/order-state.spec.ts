import {
    availableActions,
    buyerReceiveAvailableAt,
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
        // confirmed -> completed needs a confirmation time and the wait to pass
        expect(canTransition("receive", "confirmed")).toBe(false);
        expect(canTransition("cancel", "handed_over")).toBe(false);
        expect(canTransition("dispute", "pending")).toBe(false);
    });

    it("lists actions per actor", () => {
        expect(availableActions("pending", "seller").sort()).toEqual(["cancel", "confirm"]);
        expect(availableActions("pending", "buyer")).toEqual(["cancel"]);
        expect(availableActions("handed_over", "buyer").sort()).toEqual(["dispute", "receive"]);
    });

    it("lets the buyer receive a confirmed order only after the wait", () => {
        const confirmedAt = new Date("2026-12-01T00:00:00Z");
        const at = (hours: number) => new Date(confirmedAt.getTime() + hours * 3_600_000);
        expect(canTransition("receive", "confirmed", { confirmedAt, now: at(23.9) })).toBe(false);
        expect(canTransition("receive", "confirmed", { confirmedAt, now: at(24) })).toBe(true);
        expect(availableActions("confirmed", "buyer", { confirmedAt, now: at(1) }).sort()).toEqual(["cancel", "dispute"]);
        expect(availableActions("confirmed", "buyer", { confirmedAt, now: at(30) }).sort()).toEqual(["cancel", "dispute", "receive"]);
        expect(availableActions("confirmed", "seller", { confirmedAt, now: at(30) })).not.toContain("receive");
        expect(buyerReceiveAvailableAt(confirmedAt).toISOString()).toBe(at(24).toISOString());
        process.env.BUYER_RECEIVE_WAIT_HOURS = "6";
        try {
            expect(canTransition("receive", "confirmed", { confirmedAt, now: at(6) })).toBe(true);
        } finally {
            delete process.env.BUYER_RECEIVE_WAIT_HOURS;
        }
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
