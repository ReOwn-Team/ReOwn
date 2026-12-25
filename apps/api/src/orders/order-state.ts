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
        from: ["handed_over"],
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

export type TransitionContext = {
    reservationExpiresAt?: Date | null;
    now?: Date;
};

export function canTransition(
    action: OrderAction,
    from: string,
    context: TransitionContext = {},
): boolean {
    if (!(ORDER_TRANSITIONS[action].from as readonly string[]).includes(from))
        return false;
    // A lapsed reservation can no longer be accepted.
    if (action === "confirm" && context.reservationExpiresAt)
        return context.reservationExpiresAt >= (context.now ?? new Date());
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
