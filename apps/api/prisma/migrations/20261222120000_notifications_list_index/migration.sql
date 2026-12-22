-- Newest-first paging of the in-app notification list.
CREATE INDEX "notifications_user_id_created_at_id_index" ON "notifications"("user_id", "created_at" DESC, "id" DESC);
