ALTER TABLE "chat_messages" ADD COLUMN "archive_key" TEXT;
CREATE INDEX "chat_messages_brand_id_archive_key_idx" ON "chat_messages"("brand_id", "archive_key");
CREATE INDEX "chat_messages_archive_pending_idx" ON "chat_messages"("created_at", "brand_id") WHERE "archive_key" IS NULL;
