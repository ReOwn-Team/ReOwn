-- Simulated credit only. Existing orders and unpaid installments are retained.
ALTER TABLE "installments" ALTER COLUMN "paid_at" DROP NOT NULL;
CREATE TABLE "credit_wallets" (
  "user_id" UUID PRIMARY KEY REFERENCES "users"("id"),
  "credit_limit" INTEGER NOT NULL DEFAULT 0 CHECK ("credit_limit" >= 0),
  "outstanding" INTEGER NOT NULL DEFAULT 0 CHECK ("outstanding" >= 0 AND "outstanding" <= "credit_limit")
);
CREATE TABLE "credit_purchases" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL REFERENCES "users"("id"),
  "idempotency_key" UUID NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "order_id" UUID NOT NULL UNIQUE REFERENCES "orders"("id"),
  UNIQUE ("user_id", "idempotency_key")
);
CREATE TABLE "credit_repayments" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL REFERENCES "users"("id"),
  "idempotency_key" UUID NOT NULL,
  "installment_id" UUID NOT NULL UNIQUE REFERENCES "installments"("id"),
  UNIQUE ("user_id", "idempotency_key")
);
