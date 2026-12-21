import type { OrderStatus } from "../dtos/order.dto";

export type OrderActor = "buyer" | "seller";
export type OrderAction =
    | "confirm"
    | "handover"
    | "receive"
    | "cancel"
    | "dispute";

/**
 * Single source of truth for the order lifecycle.
 *
 *   pending --confirm(seller)--> confirmed --handover(seller)--> handed_over --receive(buyer)--> completed
 *   confirmed --receive(buyer)--> completed   only once BUYER_RECEIVE_WAIT_HOURS (default 24h)
 *                                             have passed since confirmedAt and the seller never
 *                                             pressed handover (see canBuyerReceiveEarly)
 *   pending|confirmed --cancel(buyer|seller)--> cancelled
 *   confirmed|handed_over --dispute(buyer|seller)--> disputed   (an admin resolves it via the report)
 *
 * completed, cancelled and disputed are terminal for the participants.
 */
export const ORDER_TRANSITIONS: Record<
    OrderAction,
    { from: readonly OrderStatus[]; to: OrderStatus; actors: readonly OrderActor[] }
> = {
    confirm: { from: ["pending"], to: "confirmed", actors: ["seller"] },
    handover: { from: ["confirmed"], to: "handed_over", actors: ["seller"] },
    receive: {
        from: ["handed_over", "confirmed"],
        to: "completed",
        actors: ["buyer"],
    },
    cancel: {
        from: ["pending", "confirmed"],
        to: "cancelled",
        actors: ["buyer", "seller"],
    },
    dispute: {
        from: ["confirmed", "handed_over"],
        to: "disputed",
        actors: ["buyer", "seller"],
    },
};

export function canActorDo(action: OrderAction, actor: OrderActor): boolean {
    return ORDER_TRANSITIONS[action].actors.includes(actor);
}

/** Hours after confirmation before the buyer may mark "received" without the seller's handover. */
export function buyerReceiveWaitHours(): number {
    const value = Number(process.env.BUYER_RECEIVE_WAIT_HOURS);
    return Number.isFinite(value) && value >= 0 ? value : 24;
}

export function buyerReceiveAvailableAt(confirmedAt: Date): Date {
    return new Date(confirmedAt.getTime() + buyerReceiveWaitHours() * 3_600_000);
}

export type TransitionContext = { confirmedAt?: Date | null; now?: Date };

export function canTransition(
    action: OrderAction,
    from: string,
    context: TransitionContext = {},
): boolean {
    if (!(ORDER_TRANSITIONS[action].from as readonly string[]).includes(from))
        return false;
    // receive straight from confirmed: only after the wait, and only when the
    // order has a confirmation time to count from.
    if (action === "receive" && from === "confirmed") {
        if (!context.confirmedAt) return false;
        const now = context.now ?? new Date();
        return now >= buyerReceiveAvailableAt(context.confirmedAt);
    }
    return true;
}

/** Actions currently available to an actor, for the UI. */
export function availableActions(
    status: string,
    actor: OrderActor,
    context: TransitionContext = {},
): OrderAction[] {
    return (Object.keys(ORDER_TRANSITIONS) as OrderAction[]).filter(
        (action) =>
            canActorDo(action, actor) && canTransition(action, status, context),
    );
}
