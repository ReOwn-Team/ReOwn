BEGIN;

ALTER TABLE "sessions" ALTER COLUMN "ip_address" TYPE TEXT USING NULL;

CREATE INDEX "sessions_user_id_index" ON "sessions"("user_id");
CREATE INDEX "sessions_expires_at_index" ON "sessions"("expires_at");
CREATE INDEX "sessions_revoked_at_index" ON "sessions"("revoked_at");
CREATE INDEX "verification_challenges_user_id_index" ON "verification_challenges"("user_id");
CREATE INDEX "categories_parent_id_index" ON "categories"("parent_id");
CREATE INDEX "products_seller_id_index" ON "products"("seller_id");
CREATE INDEX "products_category_id_index" ON "products"("category_id");
CREATE INDEX "product_images_product_id_index" ON "product_images"("product_id");
CREATE INDEX "orders_product_id_index" ON "orders"("product_id");
CREATE INDEX "orders_buyer_id_index" ON "orders"("buyer_id");
CREATE INDEX "orders_seller_id_index" ON "orders"("seller_id");
CREATE INDEX "orders_cancelled_by_index" ON "orders"("cancelled_by");
CREATE INDEX "payments_order_id_index" ON "payments"("order_id");
CREATE INDEX "installment_plans_order_id_index" ON "installment_plans"("order_id");
CREATE INDEX "installments_plan_id_index" ON "installments"("plan_id");
CREATE INDEX "reviews_order_id_index" ON "reviews"("order_id");
CREATE INDEX "reviews_reviewer_id_index" ON "reviews"("reviewer_id");
CREATE INDEX "reviews_reviewee_id_index" ON "reviews"("reviewee_id");
CREATE INDEX "reports_reporter_id_index" ON "reports"("reporter_id");
CREATE INDEX "reports_product_id_index" ON "reports"("product_id");
CREATE INDEX "reports_order_id_index" ON "reports"("order_id");
CREATE INDEX "reports_reported_user_id_index" ON "reports"("reported_user_id");
CREATE INDEX "reports_assigned_to_index" ON "reports"("assigned_to");
CREATE INDEX "audit_logs_actor_id_index" ON "audit_logs"("actor_id");

COMMIT;
