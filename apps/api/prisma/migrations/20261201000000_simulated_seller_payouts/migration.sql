-- This is a simulated seller entitlement, not a real transfer or payment instruction.
CREATE TABLE "simulated_seller_payouts" (
    "id" UUID PRIMARY KEY,
    "order_id" UUID NOT NULL UNIQUE REFERENCES "orders"("id"),
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "status" VARCHAR(20) NOT NULL CHECK ("status" = 'paid'),
    "paid_at" TIMESTAMP(0) NOT NULL
);

-- Existing credit purchases already represented sellers as fully paid in the simulation.
INSERT INTO "simulated_seller_payouts" ("id", "order_id", "amount", "status", "paid_at")
SELECT gen_random_uuid(), o."id", o."total_price", 'paid', COALESCE(o."confirmed_at", CURRENT_TIMESTAMP)
FROM "credit_purchases" cp
JOIN "orders" o ON o."id" = cp."order_id";
