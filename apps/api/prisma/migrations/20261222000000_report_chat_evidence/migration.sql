-- Generated with `prisma migrate diff --from-schema <previous schema.prisma>
-- --to-schema prisma/schema.prisma --script`, plus the best-effort backfill
-- block at the end. Not yet applied against a real PostgreSQL instance.
-- Chat reports (module E) keep their evidence in real columns instead of a
-- "[chat conv=… msg=…]" prefix in the description.
BEGIN;

-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "conversation_id" UUID,
ADD COLUMN     "message_id" UUID;

-- CreateIndex
CREATE INDEX "reports_conversation_id_index" ON "reports"("conversation_id");

-- CreateIndex
CREATE INDEX "reports_message_id_index" ON "reports"("message_id");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill (raw SQL, not produced by migrate diff): reports filed by the
-- first chat build carried the ids in the description prefix. Only ids that
-- still exist are linked; the description text is left untouched.
UPDATE "reports" AS r
SET "conversation_id" = c."id"
FROM "conversations" AS c
WHERE r."conversation_id" IS NULL
  AND r."description" LIKE '[chat conv=%'
  AND c."id"::text = substring(r."description" from '^\[chat conv=([0-9a-fA-F-]{36})');

UPDATE "reports" AS r
SET "message_id" = m."id"
FROM "messages" AS m
WHERE r."message_id" IS NULL
  AND r."conversation_id" = m."conversation_id"
  AND m."id"::text = substring(r."description" from '^\[chat conv=[^]]* msg=([0-9a-fA-F-]{36})\]');

COMMIT;
