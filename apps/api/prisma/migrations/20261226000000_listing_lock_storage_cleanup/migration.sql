-- AlterTable
ALTER TABLE "products" ADD COLUMN     "moderation_lock_report_id" UUID,
ADD COLUMN     "moderation_locked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deleted_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "storage_deletions" (
    "id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "reason" VARCHAR(50) NOT NULL,
    "not_before" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "storage_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "storage_deletions_pending_index" ON "storage_deletions"("deleted_at", "not_before");

-- CreateIndex
CREATE UNIQUE INDEX "storage_deletions_object_key_unique" ON "storage_deletions"("object_key");

-- Backfill: lock listings that a report decision hid and that have not been
-- published or approved again since. audit_logs and products timestamps are UTC.
WITH "decisions" AS (
    SELECT DISTINCT ON (r."product_id")
        r."product_id", r."id" AS "report_id", a."created_at" AS "decided_at"
    FROM "audit_logs" a
    JOIN "reports" r ON r."id" = a."entity_id"
    WHERE a."action" = 'admin.report.resolve'
        AND a."entity_type" = 'report'
        AND a."metadata" ->> 'productHidden' = 'true'
        AND r."product_id" IS NOT NULL
    ORDER BY r."product_id", a."created_at" DESC
)
UPDATE "products" p
SET "moderation_locked_at" = d."decided_at" AT TIME ZONE 'UTC',
    "moderation_lock_report_id" = d."report_id"
FROM "decisions" d
WHERE p."id" = d."product_id"
    AND p."status" = 'hidden'
    AND p."deleted_at" IS NULL
    AND (p."published_at" IS NULL OR p."published_at" <= d."decided_at")
    AND NOT EXISTS (
        SELECT 1 FROM "product_reviews" v
        WHERE v."product_id" = p."id"
            AND v."status" = 'approved'
            AND v."reviewed_at" > d."decided_at" AT TIME ZONE 'UTC'
    );

-- Backfill: accounts erased before this column existed start their retention
-- period now.
UPDATE "users" SET "deleted_at" = CURRENT_TIMESTAMP
WHERE "status" = 'deleted' AND "deleted_at" IS NULL;
