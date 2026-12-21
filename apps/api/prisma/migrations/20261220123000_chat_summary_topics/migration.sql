ALTER TABLE "chat_summaries" ADD COLUMN "scope_key" TEXT NOT NULL DEFAULT 'general';
DROP INDEX "chat_summaries_brand_id_covers_until_idx";
CREATE INDEX "chat_summaries_brand_id_scope_key_covers_until_idx" ON "chat_summaries"("brand_id", "scope_key", "covers_until");
