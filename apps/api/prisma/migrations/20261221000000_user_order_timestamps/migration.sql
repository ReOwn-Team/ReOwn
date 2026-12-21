-- Generated with `prisma migrate diff --from-schema <previous schema.prisma>
-- --to-schema prisma/schema.prisma --script`, plus the best-effort backfill
-- block at the end. Not yet applied against a real PostgreSQL instance.
BEGIN;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "created_at" TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "completed_at" TIMESTAMP(0),
ADD COLUMN     "created_at" TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updated_at" TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "orders_buyer_id_created_at_index" ON "orders"("buyer_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_seller_id_created_at_index" ON "orders"("seller_id", "created_at");

-- Backfill (raw SQL, not produced by migrate diff).
-- Orders: the order lifecycle has always written audit_logs rows, so the real
-- timestamps can be recovered from them.
UPDATE "orders" o
SET "created_at" = a."created_at"
FROM "audit_logs" a
WHERE a."entity_type" = 'order'
  AND a."action" = 'order.created'
  AND a."entity_id" = o."id";

UPDATE "orders" o
SET "completed_at" = a."created_at"
FROM "audit_logs" a
WHERE o."status" = 'completed'
  AND a."entity_type" = 'order'
  AND a."action" = 'order.receive'
  AND a."entity_id" = o."id";

UPDATE "orders" o
SET "updated_at" = COALESCE(
    (SELECT MAX(a."created_at") FROM "audit_logs" a
     WHERE a."entity_type" = 'order' AND a."entity_id" = o."id"),
    o."created_at");

-- Users: there was no signup timestamp. Use the earliest trace we have
-- (a listing or an audit entry); users with none keep the
-- migration time.
UPDATE "users" u
SET "created_at" = t."first_seen"
FROM (
    SELECT x."user_id", MIN(x."at") AS "first_seen"
    FROM (
        SELECT "seller_id" AS "user_id", "created_at" AS "at" FROM "products"
        UNION ALL
        SELECT "actor_id", "created_at" FROM "audit_logs" WHERE "actor_id" IS NOT NULL
    ) x
    GROUP BY x."user_id"
) t
WHERE t."user_id" = u."id" AND t."first_seen" < u."created_at";

COMMIT;
