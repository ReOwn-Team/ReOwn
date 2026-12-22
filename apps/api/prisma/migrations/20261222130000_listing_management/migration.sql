-- AlterTable
ALTER TABLE "products" ADD COLUMN "bumped_at" TIMESTAMPTZ(3),
ADD COLUMN "expires_at" TIMESTAMPTZ(3),
ADD COLUMN "sold_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "product_price_changes" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "old_price" INTEGER NOT NULL,
    "new_price" INTEGER NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_price_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_views" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "viewer_hash" VARCHAR(64) NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_price_changes_product_changed_index" ON "product_price_changes"("product_id", "changed_at");

-- CreateIndex
CREATE INDEX "product_views_day_index" ON "product_views"("day");

-- CreateIndex
CREATE UNIQUE INDEX "product_views_product_viewer_day_unique" ON "product_views"("product_id", "viewer_hash", "day");

-- AddForeignKey
ALTER TABLE "product_price_changes" ADD CONSTRAINT "product_price_changes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_views" ADD CONSTRAINT "product_views_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
